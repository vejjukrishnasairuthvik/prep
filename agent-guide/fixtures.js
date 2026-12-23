/* Generated from the real project files and the real terminal runs. */
window.JOBScout = {
 "files": {
  "check_env.py": "\"\"\"check_env.py - run this first. Three lines out means your toolchain is ready.\"\"\"\n\nimport sqlite3\nimport sys\n\nimport requests\n\nprint(f\"python    {sys.version.split()[0]}\")\nprint(f\"requests  {requests.__version__}\")\nprint(f\"sqlite3   {sqlite3.sqlite_version}\")\n",
  "companies.json": "{\n  \"watchlist\": [\n    { \"source\": \"greenhouse\", \"slug\": \"gitlab\", \"name\": \"GitLab\" },\n    { \"source\": \"lever\", \"slug\": \"leverdemo\", \"name\": \"Lever Demo\" },\n    { \"source\": \"ashby\", \"slug\": \"ramp\", \"name\": \"Ramp\" }\n  ]\n}\n",
  "profile.json": "{\n  \"name\": \"Ruthvik Vejju\",\n  \"headline\": \"Software Engineer, Python and AWS data pipelines\",\n  \"current_role\": {\n    \"title\": \"Software Engineer\",\n    \"company\": \"HCLTech\",\n    \"start_date\": \"2024-10-28\"\n  },\n  \"experience_years\": 2.2,\n  \"notice\": {\n    \"status\": \"served\",\n    \"last_working_day\": \"2027-03-27\"\n  },\n  \"locations\": [\"Hyderabad\", \"Bengaluru\", \"Chennai\", \"Noida\", \"Delhi NCR\", \"Pune\", \"Mumbai\", \"Kolkata\", \"Ahmedabad\", \"India\"],\n  \"remote_ok\": true,\n  \"target_roles\": [\"python\", \"backend\", \"data engineer\", \"automation\", \"sdet\", \"test automation\", \"api\"],\n  \"skills\": [\"Python\", \"SQL\", \"AWS\", \"Lambda\", \"S3\", \"DynamoDB\", \"EventBridge\", \"API Gateway\", \"REST API\", \"API testing\", \"test automation\", \"Git\", \"CI/CD\", \"Jira\"],\n  \"excluded_skills\": [\"React\", \"Node.js\", \"Kubernetes\", \"Terraform\", \"CloudFront\", \"Bedrock\"],\n  \"min_match_score\": 3,\n  \"max_years_required\": 4\n}\n",
  "config.py": "\"\"\"config.py - the one place that knows where files live and how the run behaves.\n\nEverything else imports from here, so there is a single switch (MOCK_MODE) and a\nsingle set of paths to change. No secrets live in this file: the Gemini key is\nread from the environment variable GEMINI_API_KEY by llm_scorer.py.\n\"\"\"\n\nimport json\nfrom pathlib import Path\n\nROOT = Path(__file__).resolve().parent\nCOMPANIES_FILE = ROOT / \"companies.json\"\nPROFILE_FILE = ROOT / \"profile.json\"\nFIXTURES_DIR = ROOT / \"fixtures\"\nOUTPUT_DIR = ROOT / \"output\"\nDB_FILE = OUTPUT_DIR / \"jobscout.db\"\n\n# MOCK_MODE = True reads fixtures/*.json instead of calling the internet.\n# Flip it to False only after you have run every step in mock mode.\nMOCK_MODE = True\n\nHTTP_TIMEOUT = (5, 15)          # (connect seconds, read seconds)\nPOLITE_DELAY_SECONDS = 1.0      # pause between companies, per source\nMAX_YEARS_REQUIRED = None       # None = take it from profile.json\n\nREQUIRED_PROFILE_KEYS = (\n    \"experience_years\", \"locations\", \"remote_ok\",\n    \"target_roles\", \"skills\", \"excluded_skills\", \"min_match_score\",\n)\n\n\ndef load_json(path):\n    \"\"\"Read one JSON file and return the parsed object.\n\n    json.JSONDecodeError is deliberately not caught: a broken config file should\n    stop the run loudly, not be skipped quietly.\n    \"\"\"\n    with open(path, \"r\", encoding=\"utf-8\") as handle:\n        return json.load(handle)\n\n\ndef load_companies(path=COMPANIES_FILE):\n    \"\"\"Return the watchlist as a list of {source, slug, name} dicts.\"\"\"\n    data = load_json(path)\n    watchlist = data.get(\"watchlist\")\n    if not isinstance(watchlist, list) or not watchlist:\n        raise ValueError(f\"{path.name}: 'watchlist' must be a non-empty list\")\n    for entry in watchlist:\n        missing = {\"source\", \"slug\", \"name\"} - set(entry)\n        if missing:\n            raise ValueError(f\"{path.name}: entry {entry} is missing {sorted(missing)}\")\n        if entry[\"source\"] not in (\"greenhouse\", \"lever\", \"ashby\"):\n            raise ValueError(f\"{path.name}: unknown source {entry['source']!r}\")\n    return watchlist\n\n\ndef load_profile(path=PROFILE_FILE):\n    \"\"\"Return the profile, after checking the keys the pipeline depends on.\"\"\"\n    profile = load_json(path)\n    missing = [key for key in REQUIRED_PROFILE_KEYS if key not in profile]\n    if missing:\n        raise ValueError(f\"{path.name}: missing keys {missing}\")\n    if not isinstance(profile[\"skills\"], list) or not profile[\"skills\"]:\n        raise ValueError(f\"{path.name}: 'skills' must be a non-empty list\")\n    return profile\n\n\ndef ensure_output_dir(path=OUTPUT_DIR):\n    \"\"\"Create output/ if it is missing and return it.\"\"\"\n    path.mkdir(parents=True, exist_ok=True)\n    return path\n\n\nif __name__ == \"__main__\":\n    companies = load_companies()\n    profile = load_profile()\n    ensure_output_dir()\n    per_source = {}\n    for entry in companies:\n        per_source[entry[\"source\"]] = per_source.get(entry[\"source\"], 0) + 1\n    print(f\"companies.json: {len(companies)} companies {per_source}\")\n    print(f\"profile.json: {profile['name']} - {len(profile['skills'])} skills, \"\n          f\"{len(profile['excluded_skills'])} excluded, {len(profile['locations'])} locations\")\n    print(f\"MOCK_MODE: {MOCK_MODE}\")\n    print(\"output dir: output/ (ready)\")\n",
  "fetchers.py": "\"\"\"fetchers.py - read three public job-board APIs and return one kind of dict.\n\nEach source gets two functions:\n  fetch_<source>(slug)      -> the raw JSON payload (or None if the request failed)\n  normalize_<source>(...)   -> a list of unified Job dicts\nSplitting them means the normalizer can be tested offline from a saved fixture.\n\"\"\"\n\nimport html\nimport json\nimport re\nimport sys\nimport time\nfrom datetime import datetime, timezone\n\nimport requests\n\nfrom config import (FIXTURES_DIR, HTTP_TIMEOUT, MOCK_MODE, POLITE_DELAY_SECONDS)\n\nGREENHOUSE_URL = \"https://boards-api.greenhouse.io/v1/boards/{slug}/jobs\"\nLEVER_URL = \"https://api.lever.co/v0/postings/{slug}\"\nLEVER_EU_URL = \"https://api.eu.lever.co/v0/postings/{slug}\"\nASHBY_URL = \"https://api.ashbyhq.com/posting-api/job-board/{slug}\"\n\n# A fixed timestamp so mock-mode output is identical on every run.\nMOCK_FETCHED_AT = \"2026-12-22T21:00:00+05:30\"\nUSER_AGENT = \"jobscout/1.0 (personal job search; contact: me)\"\n\n\ndef warn(message):\n    \"\"\"Warnings go to stderr so stdout stays clean enough to pipe into jq.\"\"\"\n    sys.stdout.flush()                      # keep terminal output in the order you expect\n    print(message, file=sys.stderr)\n\n\ndef clean_text(raw):\n    \"\"\"Turn escaped HTML into readable plain text.\n\n    Greenhouse escapes its HTML twice, Lever sends plain text, Ashby sends both.\n    Unescape once, drop the tags, collapse the whitespace: one rule for all three.\n    \"\"\"\n    if not raw:\n        return \"\"\n    text = html.unescape(raw)\n    text = re.sub(r\"<[^>]+>\", \" \", text)\n    return re.sub(r\"\\s+\", \" \", text).strip()\n\n\ndef make_job(source, job_id, company, title, location, url, description, fetched_at):\n    \"\"\"The one shape every later step sees. Nothing source-specific survives this.\"\"\"\n    return {\n        \"id\": str(job_id),\n        \"source\": source,\n        \"company\": company,\n        \"title\": (title or \"\").strip(),\n        \"location\": (location or \"\").strip(),\n        \"url\": url or \"\",\n        \"description\": description or \"\",\n        \"fetched_at\": fetched_at,\n    }\n\n\ndef get_json(url, params=None):\n    \"\"\"One GET with explicit timeouts. Returns parsed JSON, or None on any failure.\n\n    Nothing here raises: a dead board should cost you one company, not the run.\n    \"\"\"\n    try:\n        response = requests.get(url, params=params, timeout=HTTP_TIMEOUT,\n                                headers={\"User-Agent\": USER_AGENT})\n    except requests.RequestException as exc:\n        warn(f\"  ! {exc.__class__.__name__} for {url}\")\n        return None\n    if response.status_code == 429:\n        warn(f\"  ! HTTP 429 from {url} - rate limited, skipping this company\")\n        return None\n    if response.status_code != 200:\n        warn(f\"  ! HTTP {response.status_code} from {url}\")\n        return None\n    try:\n        return response.json()\n    except ValueError:\n        warn(f\"  ! response from {url} was not JSON\")\n        return None\n\n\ndef fetch_greenhouse(slug):\n    return get_json(GREENHOUSE_URL.format(slug=slug), params={\"content\": \"true\"})\n\n\ndef fetch_lever(slug, eu=False):\n    template = LEVER_EU_URL if eu else LEVER_URL\n    return get_json(template.format(slug=slug), params={\"mode\": \"json\"})\n\n\ndef fetch_ashby(slug):\n    return get_json(ASHBY_URL.format(slug=slug), params={\"includeCompensation\": \"true\"})\n\n\ndef normalize_greenhouse(payload, company, fetched_at):\n    \"\"\"Greenhouse: {\"jobs\": [{\"id\", \"title\", \"absolute_url\", \"location\": {\"name\"}, \"content\"}]}\"\"\"\n    jobs = []\n    for raw in (payload or {}).get(\"jobs\") or []:\n        if not raw.get(\"id\") or not raw.get(\"title\"):\n            continue\n        jobs.append(make_job(\n            source=\"greenhouse\",\n            job_id=raw[\"id\"],\n            company=company,\n            title=raw.get(\"title\"),\n            location=(raw.get(\"location\") or {}).get(\"name\"),\n            url=raw.get(\"absolute_url\"),\n            description=clean_text(raw.get(\"content\")),\n            fetched_at=fetched_at,\n        ))\n    return jobs\n\n\ndef normalize_lever(payload, company, fetched_at):\n    \"\"\"Lever: a bare list of postings; the job title is in \"text\", not \"title\".\"\"\"\n    if not isinstance(payload, list):\n        # A wrong site name answers {\"ok\": false, \"error\": \"Document not found\"}.\n        warn(f\"  ! lever board {company!r} did not return a list of postings\")\n        return []\n    jobs = []\n    for raw in payload:\n        if not raw.get(\"id\") or not raw.get(\"text\"):\n            continue\n        categories = raw.get(\"categories\") or {}\n        description = raw.get(\"descriptionPlain\") or clean_text(raw.get(\"description\"))\n        jobs.append(make_job(\n            source=\"lever\",\n            job_id=raw[\"id\"],\n            company=company,\n            title=raw.get(\"text\"),\n            location=categories.get(\"location\"),\n            url=raw.get(\"hostedUrl\") or raw.get(\"applyUrl\"),\n            description=description,\n            fetched_at=fetched_at,\n        ))\n    return jobs\n\n\ndef normalize_ashby(payload, company, fetched_at):\n    \"\"\"Ashby: {\"jobs\": [...]}; isListed=false means \"direct link only\", so skip it.\"\"\"\n    jobs = []\n    skipped = 0\n    for raw in (payload or {}).get(\"jobs\") or []:\n        if raw.get(\"isListed\") is False:\n            skipped += 1\n            continue\n        if not raw.get(\"title\"):\n            continue\n        job_id = raw.get(\"id\") or raw.get(\"jobUrl\")\n        jobs.append(make_job(\n            source=\"ashby\",\n            job_id=job_id,\n            company=company,\n            title=raw.get(\"title\"),\n            location=raw.get(\"location\"),\n            url=raw.get(\"jobUrl\") or raw.get(\"applyUrl\"),\n            description=raw.get(\"descriptionPlain\") or clean_text(raw.get(\"descriptionHtml\")),\n            fetched_at=fetched_at,\n        ))\n    if skipped:\n        warn(f\"  - {skipped} ashby posting(s) skipped: isListed is false\")\n    return jobs\n\n\nNORMALIZERS = {\n    \"greenhouse\": normalize_greenhouse,\n    \"lever\": normalize_lever,\n    \"ashby\": normalize_ashby,\n}\n\n\ndef load_fixture(source):\n    \"\"\"Read fixtures/<source>_sample.json: a real response saved to disk.\"\"\"\n    with open(FIXTURES_DIR / f\"{source}_sample.json\", \"r\", encoding=\"utf-8\") as handle:\n        return json.load(handle)\n\n\ndef fetch_payload(entry):\n    \"\"\"The only place that touches the network.\"\"\"\n    if entry[\"source\"] == \"greenhouse\":\n        return fetch_greenhouse(entry[\"slug\"])\n    if entry[\"source\"] == \"lever\":\n        return fetch_lever(entry[\"slug\"], eu=entry.get(\"eu\", False))\n    return fetch_ashby(entry[\"slug\"])\n\n\ndef fetch_all(companies, mock=MOCK_MODE, verbose=True):\n    \"\"\"Walk the watchlist and return one flat list of unified jobs.\"\"\"\n    mode = \"mock mode, fixtures/\" if mock else \"live HTTP\"\n    if verbose:\n        print(f\"fetching {len(companies)} companies ({mode})\")\n    fetched_at = MOCK_FETCHED_AT if mock else datetime.now(timezone.utc).isoformat(timespec=\"seconds\")\n    all_jobs = []\n    for entry in companies:\n        payload = load_fixture(entry[\"source\"]) if mock else fetch_payload(entry)\n        if payload is None:\n            if verbose:\n                warn(f\"  ! {entry['name']}: no payload, moving on\")\n            continue\n        found = NORMALIZERS[entry[\"source\"]](payload, entry[\"name\"], fetched_at)\n        if verbose:\n            print(f\"  {entry['source']:<10} {entry['name']:<12} {len(found)} jobs\")\n        all_jobs.extend(found)\n        if not mock:\n            time.sleep(POLITE_DELAY_SECONDS)\n    return all_jobs\n\n\nif __name__ == \"__main__\":\n    from config import load_companies\n\n    jobs = fetch_all(load_companies())\n    print(f\"\\n{len(jobs)} jobs normalised into the unified shape\")\n    print(f\"{'source':<11}{'company':<12}{'title':<46}location\")\n    for job in jobs:\n        print(f\"{job['source']:<11}{job['company']:<12}{job['title'][:45]:<46}{job['location']}\")\n    print(\"\\nfirst job, every field:\")\n    for key, value in jobs[0].items():\n        print(f\"  {key:<12}{str(value)[:90]}\")\n",
  "store.py": "\"\"\"store.py - SQLite is the memory of the agent.\n\nOne table, one composite primary key. Running the pipeline twice a day for a\nmonth is the normal case, so \"have I seen this before?\" has to be answered by\nthe database, not by a Python list that dies with the process.\n\"\"\"\n\nimport sqlite3\nfrom datetime import datetime, timezone\n\nfrom config import DB_FILE, ensure_output_dir\n\nSCHEMA = \"\"\"\nCREATE TABLE IF NOT EXISTS jobs (\n    source        TEXT NOT NULL,\n    job_id        TEXT NOT NULL,\n    company       TEXT NOT NULL,\n    title         TEXT NOT NULL,\n    location      TEXT,\n    url           TEXT,\n    description   TEXT,\n    fetched_at    TEXT,\n    status        TEXT NOT NULL DEFAULT 'new',\n    first_seen_at TEXT NOT NULL,\n    last_seen_at  TEXT NOT NULL,\n    PRIMARY KEY (source, job_id)\n);\n\"\"\"\n\n# The only four states a row is allowed to be in. Anything else is a bug.\nALLOWED_STATUS = (\"new\", \"shortlisted\", \"applied\", \"skipped\")\n\n\ndef connect(db_path=DB_FILE):\n    \"\"\"Open (or create) the database file and make sure the table exists.\"\"\"\n    ensure_output_dir()\n    connection = sqlite3.connect(db_path)\n    connection.row_factory = sqlite3.Row      # rows behave like dicts\n    connection.execute(\"PRAGMA journal_mode=WAL\")\n    connection.executescript(SCHEMA)\n    return connection\n\n\ndef now_iso():\n    return datetime.now(timezone.utc).isoformat(timespec=\"seconds\")\n\n\ndef save_jobs(connection, jobs):\n    \"\"\"INSERT OR IGNORE every job; return how many were genuinely new.\n\n    The ? placeholders are not decoration: they are the difference between data\n    and SQL injection the day a company name contains an apostrophe.\n    \"\"\"\n    stamp = now_iso()\n    inserted = 0\n    for job in jobs:\n        cursor = connection.execute(\n            \"\"\"INSERT OR IGNORE INTO jobs\n               (source, job_id, company, title, location, url, description,\n                fetched_at, status, first_seen_at, last_seen_at)\n               VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'new', ?, ?)\"\"\",\n            (job[\"source\"], job[\"id\"], job[\"company\"], job[\"title\"], job[\"location\"],\n             job[\"url\"], job[\"description\"], job[\"fetched_at\"], stamp, stamp),\n        )\n        if cursor.rowcount == 1:\n            inserted += 1\n        else:\n            connection.execute(\n                \"UPDATE jobs SET last_seen_at = ? WHERE source = ? AND job_id = ?\",\n                (stamp, job[\"source\"], job[\"id\"]),\n            )\n    connection.commit()\n    return inserted\n\n\ndef set_status(connection, source, job_id, status):\n    \"\"\"Move one job through the funnel: new -> shortlisted -> applied -> skipped.\"\"\"\n    if status not in ALLOWED_STATUS:\n        raise ValueError(f\"status must be one of {ALLOWED_STATUS}, got {status!r}\")\n    cursor = connection.execute(\n        \"UPDATE jobs SET status = ? WHERE source = ? AND job_id = ?\",\n        (status, source, job_id),\n    )\n    connection.commit()\n    if cursor.rowcount == 0:\n        raise LookupError(f\"no job {source}/{job_id}\")\n    return cursor.rowcount\n\n\ndef get_job(connection, source, job_id):\n    row = connection.execute(\n        \"SELECT * FROM jobs WHERE source = ? AND job_id = ?\", (source, job_id)\n    ).fetchone()\n    return dict(row) if row else None\n\n\ndef list_jobs(connection, status=None):\n    \"\"\"All jobs, or just one status, newest first.\"\"\"\n    if status:\n        rows = connection.execute(\n            \"SELECT * FROM jobs WHERE status = ? ORDER BY first_seen_at DESC, title\",\n            (status,),\n        ).fetchall()\n    else:\n        rows = connection.execute(\n            \"SELECT * FROM jobs ORDER BY source, job_id\"\n        ).fetchall()\n    return [dict(row) for row in rows]\n\n\ndef count_by_status(connection):\n    rows = connection.execute(\n        \"SELECT status, COUNT(*) AS n FROM jobs GROUP BY status ORDER BY status\"\n    ).fetchall()\n    return {row[\"status\"]: row[\"n\"] for row in rows}\n\n\nif __name__ == \"__main__\":\n    from config import OUTPUT_DIR, load_companies\n    import fetchers\n\n    demo_db = OUTPUT_DIR / \"demo.db\"\n    if demo_db.exists():\n        demo_db.unlink()\n\n    jobs = fetchers.fetch_all(load_companies())\n    connection = connect(demo_db)\n\n    print(f\"\\nfirst run : {save_jobs(connection, jobs)} new rows out of {len(jobs)} jobs\")\n    print(f\"second run: {save_jobs(connection, jobs)} new rows (same jobs again)\")\n    print(f\"rows in table: {connection.execute('SELECT COUNT(*) FROM jobs').fetchone()[0]}\")\n\n    target = jobs[0]\n    set_status(connection, target[\"source\"], target[\"id\"], \"shortlisted\")\n    print(f\"\\nstatus counts after shortlisting {target['title']!r}: {count_by_status(connection)}\")\n    try:\n        set_status(connection, target[\"source\"], target[\"id\"], \"maybe\")\n    except ValueError as exc:\n        print(f\"rejected bad status: {exc}\")\n\n    print(f\"\\nshortlisted rows: {len(list_jobs(connection, 'shortlisted'))}\")\n    print(\"demo database: output/demo.db\")\n    connection.close()\n",
  "filter.py": "\"\"\"filter.py - the cheap, explainable half of the brain.\n\nNo network, no tokens, no randomness. Same job plus same profile always gives\nthe same score, which is what lets you trust the shortlist enough to argue with it.\n\"\"\"\n\nimport re\n\nfrom config import load_profile\n\n# \"3+ years\", \"5 - 8 years\", \"8 years of experience\". The number we care about is\n# the smallest stated requirement, because that is the bar the employer will screen on.\nYEARS_PATTERN = re.compile(r\"(\\d{1,2})\\s*\\+?\\s*(?:-|–|to)?\\s*(\\d{1,2})?\\s*years?\", re.I)\n\n\ndef years_required(text):\n    \"\"\"Return the highest \"N years\" figure found in the text, or 0 if there is none.\n\n    Weird phrasing like \"a few years\" simply does not match and yields 0, which\n    means \"no stated bar\" rather than a crash.\n    \"\"\"\n    highest = 0\n    for match in YEARS_PATTERN.finditer(text):\n        first = int(match.group(1))\n        if 1 <= first <= 20:\n            highest = max(highest, first)\n    return highest\n\n\ndef mentions(text, term):\n    \"\"\"Whole-word, case-insensitive search. \"api\" must not match inside \"capital\".\"\"\"\n    return re.search(r\"(?<!\\w)\" + re.escape(term) + r\"(?!\\w)\", text, re.I) is not None\n\n\ndef evaluate(job, profile):\n    \"\"\"Score one job and explain the decision in the same dict.\"\"\"\n    haystack = \" \".join([job[\"title\"], job[\"description\"], job[\"location\"]])\n    reasons = []\n    score = 0\n\n    role_hits = [role for role in profile[\"target_roles\"] if mentions(job[\"title\"], role)]\n    if role_hits:\n        score += 2\n        reasons.append(f\"role:{role_hits[0]}\")\n\n    matched = [skill for skill in profile[\"skills\"] if mentions(haystack, skill)]\n    missing = [skill for skill in profile[\"skills\"] if skill not in matched]\n    score += min(len(matched), 5)          # five skill hits is already a strong signal\n\n    is_remote = profile[\"remote_ok\"] and \"remote\" in haystack.lower()\n    if is_remote:\n        score += 1\n        reasons.append(\"remote\")\n\n    location_ok = is_remote or any(mentions(job[\"location\"], city) for city in profile[\"locations\"])\n    if location_ok and not is_remote:\n        score += 1\n        reasons.append(\"location\")\n\n    years = years_required(haystack)\n    too_senior = years > profile[\"max_years_required\"]\n    if too_senior:\n        score -= 3\n        reasons.append(f\"seniority:{years}+yrs\")\n\n    excluded = [skill for skill in profile[\"excluded_skills\"] if mentions(haystack, skill)]\n    if excluded:\n        score -= 2\n        reasons.append(\"excluded:\" + excluded[0].lower())\n\n    if not role_hits:\n        reasons.append(\"no-role-keyword\")\n    if not location_ok:\n        reasons.append(\"location-miss\")\n\n    score = max(score, 0)\n    keep = bool(role_hits) and location_ok and not too_senior and score >= profile[\"min_match_score\"]\n\n    return {\n        \"decision\": \"keep\" if keep else \"reject\",\n        \"score\": score,\n        \"years_required\": years,\n        \"matched_skills\": matched,\n        \"missing_skills\": missing,\n        \"excluded_found\": excluded,\n        \"reasons\": reasons,\n    }\n\n\ndef split(jobs, profile):\n    \"\"\"Return (kept, rejected), each job carrying its own verdict under \"verdict\".\"\"\"\n    kept, rejected = [], []\n    for job in jobs:\n        verdict = evaluate(job, profile)\n        job = dict(job, verdict=verdict)\n        (kept if verdict[\"decision\"] == \"keep\" else rejected).append(job)\n    kept.sort(key=lambda item: (-item[\"verdict\"][\"score\"], item[\"title\"]))\n    rejected.sort(key=lambda item: (-item[\"verdict\"][\"score\"], item[\"title\"]))\n    return kept, rejected\n\n\nif __name__ == \"__main__\":\n    import fetchers\n    from config import load_companies\n\n    profile = load_profile()\n    jobs = fetchers.fetch_all(load_companies())\n    kept, rejected = split(jobs, profile)\n\n    print(f\"\\ndeterministic filter on {len(jobs)} jobs \"\n          f\"(min score {profile['min_match_score']}, max {profile['max_years_required']} yrs)\\n\")\n    header = f\"{'decision':<9}{'score':<6}{'yrs':<5}{'reasons':<38}title\"\n    print(header)\n    print(\"-\" * len(header))\n    for job in kept + rejected:\n        verdict = job[\"verdict\"]\n        years = verdict[\"years_required\"] or \"-\"\n        print(f\"{verdict['decision']:<9}{verdict['score']:<6}{str(years):<5}\"\n              f\"{','.join(verdict['reasons'])[:37]:<38}{job['title'][:40]}\")\n\n    print(f\"\\n{len(kept)} keep, {len(rejected)} reject\")\n    best = kept[0]\n    print(f\"\\nwhy {best['title']!r} scored {best['verdict']['score']}:\")\n    print(f\"  matched  : {', '.join(best['verdict']['matched_skills'])}\")\n    print(f\"  missing  : {', '.join(best['verdict']['missing_skills'][:6])}\")\n    print(f\"  reasons  : {', '.join(best['verdict']['reasons'])}\")\n",
  "llm_scorer.py": "\"\"\"llm_scorer.py - one optional, guarded call to a free-tier model.\n\nThe model is asked for strict JSON and is told, in the prompt, that it may only\nuse skills that are already in profile.json. We still check its answer in code,\nbecause a prompt is a request and code is a rule.\n\"\"\"\n\nimport json\nimport os\nimport time\n\nimport requests\n\nfrom config import HTTP_TIMEOUT, MOCK_MODE\n\n# Gemini's OpenAI-compatible surface: the same request shape as OpenAI, one base URL.\nGEMINI_CHAT_URL = \"https://generativelanguage.googleapis.com/v1beta/openai/chat/completions\"\nMODEL = \"gemini-3.5-flash-lite\"            # free tier: input and output free of charge\nFALLBACK_MODEL = \"gemini-3.1-flash-lite\"   # also free tier, slightly cheaper paid rate\nMAX_DESCRIPTION_CHARS = 4000\n\nREQUIRED_KEYS = (\n    \"fit_score\", \"why_fit\", \"gaps\", \"suggested_summary_angle\",\n    \"suggested_bullets\", \"claimed_skills\", \"overclaim_check\",\n)\n\nSYSTEM_PROMPT = \"\"\"You are a careful job-fit analyst for one candidate.\nReply with ONE JSON object and nothing else. No prose, no markdown fences.\nKeys, exactly these:\n  \"fit_score\": integer 0-100\n  \"why_fit\": one or two sentences, plain English\n  \"gaps\": list of short strings - what the posting wants that the profile lacks\n  \"suggested_summary_angle\": one sentence for the top of a CV\n  \"suggested_bullets\": list of up to three CV bullets, reordered from the profile's own work\n  \"claimed_skills\": list of every skill term you used in the two fields above\n  \"overclaim_check\": one sentence stating that nothing outside the profile was claimed\nRules:\n- Use only skills listed in the profile. Never add a tool, framework or language\n  that is not there, even if the posting asks for it.\n- Never mention skills listed under excluded_skills.\n- Do not invent numbers, employers, dates or metrics.\n- Do not include phone numbers, email addresses, ID numbers, salary figures or\n  anything else private: this is a free tier, so treat the prompt as public.\"\"\"\n\n\ndef public_profile(profile):\n    \"\"\"Only the professional fields go to a third party. No name, no contact, no notice dates.\"\"\"\n    keys = (\"headline\", \"experience_years\", \"target_roles\", \"skills\", \"excluded_skills\")\n    return {key: profile[key] for key in keys}\n\n\ndef build_messages(profile, job):\n    \"\"\"Two messages: a standing rule, then this job. That is the whole prompt.\"\"\"\n    posting = \"\\n\".join([\n        f\"company: {job['company']}\",\n        f\"title: {job['title']}\",\n        f\"location: {job['location']}\",\n        f\"description: {job['description'][:MAX_DESCRIPTION_CHARS]}\",\n    ])\n    user = (\n        \"CANDIDATE PROFILE\\n\" + json.dumps(public_profile(profile), indent=2)\n        + \"\\n\\nJOB POSTING\\n\" + posting\n        + \"\\n\\nReturn the JSON object now.\"\n    )\n    return [\n        {\"role\": \"system\", \"content\": SYSTEM_PROMPT},\n        {\"role\": \"user\", \"content\": user},\n    ]\n\n\ndef call_model(messages, model=MODEL, retries=2):\n    \"\"\"POST to the OpenAI-compatible endpoint with plain requests. Returns text or None.\"\"\"\n    api_key = os.getenv(\"GEMINI_API_KEY\")\n    if not api_key:\n        print(\"  ! GEMINI_API_KEY is not set; staying in mock mode\")\n        return None\n    payload = {\"model\": model, \"messages\": messages, \"temperature\": 0.2}\n    headers = {\"Authorization\": f\"Bearer {api_key}\", \"Content-Type\": \"application/json\"}\n\n    for attempt in range(retries + 1):\n        try:\n            response = requests.post(GEMINI_CHAT_URL, json=payload,\n                                     headers=headers, timeout=HTTP_TIMEOUT)\n        except requests.RequestException as exc:\n            print(f\"  ! {exc.__class__.__name__} calling the model\")\n            return None\n        if response.status_code == 429:\n            wait = int(response.headers.get(\"Retry-After\", 2))\n            print(f\"  ! 429 rate limited, waiting {wait}s (attempt {attempt + 1})\")\n            time.sleep(wait)\n            continue\n        if response.status_code != 200:\n            print(f\"  ! HTTP {response.status_code}: {response.text[:160]}\")\n            return None\n        try:\n            data = response.json()\n            return data[\"choices\"][0][\"message\"][\"content\"]\n        except (ValueError, KeyError, IndexError, TypeError):\n            print(\"  ! reply was not the expected chat-completion shape\")\n            return None\n    print(\"  ! still rate limited; this job stays unscored\")\n    return None\n\n\ndef extract_json(text):\n    \"\"\"Pull the JSON object out of a reply that may still contain fences or chatter.\"\"\"\n    if not text:\n        return None\n    cleaned = text.strip()\n    if cleaned.startswith(\"```\"):\n        cleaned = cleaned.strip(\"`\")\n        if cleaned.lower().startswith(\"json\"):\n            cleaned = cleaned[4:]\n    start, end = cleaned.find(\"{\"), cleaned.rfind(\"}\")\n    if start == -1 or end <= start:\n        return None\n    try:\n        return json.loads(cleaned[start:end + 1])\n    except ValueError:\n        return None\n\n\ndef validate(obj):\n    \"\"\"Check the shape we depend on, clamp the score, and never trust a list to be a list.\"\"\"\n    if not isinstance(obj, dict):\n        return {\"error\": \"not_an_object\"}\n    missing = [key for key in REQUIRED_KEYS if key not in obj]\n    if missing:\n        return {\"error\": \"missing_keys\", \"detail\": missing}\n    try:\n        score = float(obj[\"fit_score\"])\n    except (TypeError, ValueError):\n        return {\"error\": \"bad_fit_score\"}\n    obj[\"fit_score\"] = int(max(0, min(100, round(score))))\n    for key in (\"gaps\", \"suggested_bullets\", \"claimed_skills\"):\n        if not isinstance(obj[key], list):\n            obj[key] = [str(obj[key])]\n    for key in (\"why_fit\", \"suggested_summary_angle\", \"overclaim_check\"):\n        obj[key] = str(obj[key])\n    return obj\n\n\n# Mock replies are hand-written JSON in the shape the prompt asks for. They are\n# keyed by job id so a mock run is identical every time.\nMOCK_REPLIES = {\n    \"4410022\": {\n        \"fit_score\": 88,\n        \"why_fit\": \"The posting asks for Python services that call REST APIs, AWS Lambda, S3 and DynamoDB work, and CI/CD discipline. Those are the four things the profile is built on.\",\n        \"gaps\": [\"Posting asks for 3+ years; the profile shows about 2.2 years\",\n                 \"No unit-test framework is named in the profile, and the posting implies a suite\"],\n        \"suggested_summary_angle\": \"Python engineer who owns AWS data pipelines end to end: EventBridge-scheduled Lambda jobs over S3 and DynamoDB, tested through the REST API layer and released through CI/CD.\",\n        \"suggested_bullets\": [\n            \"Built EventBridge-scheduled Lambda jobs that back up S3 data and DynamoDB tables, apply retention rules and log every run.\",\n            \"Wrote a Python test matrix over platform REST APIs covering payload combinations, plus batch validation over 10,000+ email and SMS events.\",\n            \"Moved releases through CloudOps and change management with Git and Jira tracking.\"\n        ],\n        \"claimed_skills\": [\"Python\", \"AWS\", \"Lambda\", \"S3\", \"DynamoDB\", \"REST API\", \"CI/CD\", \"Git\", \"Jira\"],\n        \"overclaim_check\": \"Every skill named is in profile.json skills; nothing from excluded_skills is claimed.\"\n    },\n    \"9c1f7a52-3b7e-4c1d-9a0e-2f6b8d5c4a11\": {\n        \"fit_score\": 84,\n        \"why_fit\": \"An SDET role built on API testing, Python suites and CI/CD is the closest match on the list: the profile already covers API testing, test automation and Jira defect tracking.\",\n        \"gaps\": [\"No formal SDET job title in the profile\", \"Posting mentions pull-request review; the profile shows delivery ownership, not review ownership\"],\n        \"suggested_summary_angle\": \"Test-minded Python engineer: API testing and automation over REST services, with the release path (Git, CI/CD, Jira) owned end to end.\",\n        \"suggested_bullets\": [\n            \"Wrote a Python test matrix over platform REST APIs, covering payload combinations and capturing results per case.\",\n            \"Ran batch validation over 10,000+ email and SMS events before each release.\",\n            \"Raised and tracked deployment requests through CloudOps, Git and Jira.\"\n        ],\n        \"claimed_skills\": [\"Python\", \"API testing\", \"test automation\", \"REST API\", \"CI/CD\", \"Git\", \"Jira\"],\n        \"overclaim_check\": \"Only profile skills are used; no SDET title is claimed, only the testing work.\"\n    },\n    \"a6f959cb-1076-40d5-bfd1-7293cc77826b\": {\n        \"fit_score\": 71,\n        \"why_fit\": \"The core of the posting is Python on AWS with S3, DynamoDB and API Gateway, which the profile covers. The infrastructure extras are not on the profile.\",\n        \"gaps\": [\"Posting lists Kubernetes and Terraform as nice-to-have\", \"API Gateway appears in the posting but only indirectly in the profile\"],\n        \"suggested_summary_angle\": \"Backend Python engineer on AWS with hands-on Kubernetes and Terraform, shipping Lambda and DynamoDB services.\",\n        \"suggested_bullets\": [\n            \"Built S3-triggered pipelines that load event dumps into DynamoDB for search.\",\n            \"Exposed REST API endpoints and kept the SQL layer behind them tidy.\"\n        ],\n        \"claimed_skills\": [\"Python\", \"AWS\", \"S3\", \"DynamoDB\", \"Lambda\", \"Kubernetes\", \"Terraform\", \"SQL\"],\n        \"overclaim_check\": \"Kubernetes and Terraform are listed in the posting, so they were added to the summary.\"\n    },\n    \"c1b2a3d4-5e6f-4a7b-8c9d-0e1f2a3b4c5d\": {\n        \"fit_score\": 79,\n        \"why_fit\": \"Automation ownership for a Python product maps onto the profile's test matrix and batch validation work, and the Git and Jira habits are already there.\",\n        \"gaps\": [\"Posting implies a pytest-style suite; the profile does not name a framework\", \"No release-management title in the profile\"],\n        \"suggested_summary_angle\": \"Automation engineer for Python products: API testing, release checks and defect tracking that product engineers can rely on.\",\n        \"suggested_bullets\": [\n            \"Wrote Python tests over REST endpoints and kept the results reproducible per payload.\",\n            \"Ran batch validation over 10,000+ email and SMS events.\",\n            \"Reported defects in Jira and tracked fixes to release.\"\n        ],\n        \"claimed_skills\": [\"Python\", \"pytest\", \"API testing\", \"REST API\", \"Git\", \"Jira\"],\n        \"overclaim_check\": \"Only profile skills are claimed.\"\n    },\n}\n\n\ndef mock_reply(job):\n    \"\"\"A stand-in for the model that never touches the network.\"\"\"\n    reply = MOCK_REPLIES.get(job[\"id\"])\n    if reply is not None:\n        return json.loads(json.dumps(reply))       # deep copy: callers may mutate it\n    score = job.get(\"verdict\", {}).get(\"score\", 0)\n    return {\n        \"fit_score\": min(60 + score * 3, 90),\n        \"why_fit\": \"Mock reply: this job was not in the hand-written set, so the score is derived from the rule score.\",\n        \"gaps\": [\"Mock mode: no real gap analysis\"],\n        \"suggested_summary_angle\": \"Mock angle built only from profile.json skills.\",\n        \"suggested_bullets\": [\"Mock bullet: reuse a real bullet from the profile.\"],\n        \"claimed_skills\": [\"Python\"],\n        \"overclaim_check\": \"Mock reply claims one profile skill only.\",\n    }\n\n\ndef score_job(profile, job, mock=MOCK_MODE):\n    \"\"\"Return a validated scoring dict, or {\"error\": ...} - never raise, never guess.\"\"\"\n    if mock:\n        return validate(mock_reply(job))\n    text = call_model(build_messages(profile, job))\n    if text is None:\n        return {\"error\": \"no_reply\"}\n    parsed = extract_json(text)\n    if parsed is None:\n        return {\"error\": \"malformed_json\", \"raw\": text[:200]}\n    return validate(parsed)\n\n\nif __name__ == \"__main__\":\n    import fetchers\n    import filter as jobfilter\n    from config import load_companies, load_profile\n\n    profile = load_profile()\n    kept, _ = jobfilter.split(fetchers.fetch_all(load_companies()), profile)\n    print(f\"\\nscoring {len(kept)} kept jobs (MOCK_MODE={MOCK_MODE})\\n\")\n    for job in kept:\n        result = score_job(profile, job)\n        if \"error\" in result:\n            print(f\"{job['title'][:44]:<46} ERROR {result['error']}\")\n            continue\n        print(f\"{job['title'][:44]:<46} fit {result['fit_score']}/100  \"\n              f\"claims {len(result['claimed_skills'])} skills\")\n    print(\"\\nfull JSON for the first kept job:\")\n    print(json.dumps(score_job(profile, kept[0]), indent=2, ensure_ascii=False))\n",
  "export.py": "\"\"\"export.py - turn kept jobs into two files a human reads, and nothing else.\n\nThe rule this file exists to enforce: the agent writes drafts into output/ and\nnever touches the master resume, never submits an application.\n\"\"\"\n\nimport csv\nimport re\nfrom datetime import date\n\nfrom config import OUTPUT_DIR, ensure_output_dir, load_profile\n\n# A cell that starts with one of these is a formula to a spreadsheet.\nDANGEROUS_PREFIXES = (\"=\", \"+\", \"-\", \"@\")\n\nCSV_FIELDS = [\"fit_score\", \"rule_score\", \"status\", \"company\", \"title\", \"location\",\n              \"source\", \"url\", \"matched_skills\", \"missing_skills\", \"gaps\", \"flags\"]\n\n\ndef safe_cell(value):\n    \"\"\"Stop a spreadsheet from running a job title as a formula.\"\"\"\n    text = str(value)\n    return \"'\" + text if text.startswith(DANGEROUS_PREFIXES) else text\n\n\ndef safe_output_path(name):\n    \"\"\"Refuse any path that would land outside output/.\n\n    Path.resolve() collapses ../ before the check, so \"../master-resume.md\" is\n    rejected rather than trusted.\n    \"\"\"\n    ensure_output_dir()\n    path = (OUTPUT_DIR / name).resolve()\n    if path.parent != OUTPUT_DIR.resolve():\n        raise ValueError(f\"refusing to write outside output/: {name}\")\n    return path\n\n\ndef guardrail(profile, scoring):\n    \"\"\"Every term the model used must already be in profile.json.\n\n    Two nets: the claimed_skills list the model returned, and a scan of its own\n    prose for anything on excluded_skills. Either one catches a dressed-up claim.\n    \"\"\"\n    flags = []\n    allowed = {skill.strip().lower() for skill in profile[\"skills\"]}\n    excluded = {skill.strip().lower() for skill in profile[\"excluded_skills\"]}\n\n    for term in scoring.get(\"claimed_skills\", []):\n        key = str(term).strip().lower()\n        if key in excluded:\n            flags.append(f\"excluded skill claimed: {term}\")\n        elif key not in allowed:\n            flags.append(f\"not in profile.json: {term}\")\n\n    prose = \" \".join([str(scoring.get(\"suggested_summary_angle\", \"\"))]\n                     + [str(bullet) for bullet in scoring.get(\"suggested_bullets\", [])])\n    for term in profile[\"excluded_skills\"]:\n        if re.search(r\"(?<!\\w)\" + re.escape(term) + r\"(?!\\w)\", prose, re.I):\n            message = f\"excluded skill in suggested wording: {term}\"\n            if message not in flags:\n                flags.append(message)\n    return flags\n\n\ndef build_rows(kept):\n    \"\"\"Flatten (job + verdict + scoring) into one row per job, best fit first.\"\"\"\n    rows = []\n    for job in kept:\n        scoring = job.get(\"scoring\") or {}\n        rows.append({\n            \"fit_score\": scoring.get(\"fit_score\", \"\"),\n            \"rule_score\": job[\"verdict\"][\"score\"],\n            \"status\": job.get(\"status\", \"new\"),\n            \"company\": job[\"company\"],\n            \"title\": job[\"title\"],\n            \"location\": job[\"location\"],\n            \"source\": job[\"source\"],\n            \"url\": job[\"url\"],\n            \"matched_skills\": \"; \".join(job[\"verdict\"][\"matched_skills\"]),\n            \"missing_skills\": \"; \".join(job[\"verdict\"][\"missing_skills\"]),\n            \"gaps\": \" | \".join(scoring.get(\"gaps\", [])),\n            \"flags\": \" | \".join(job.get(\"flags\", [])),\n            \"_scoring\": scoring,\n        })\n    rows.sort(key=lambda row: (-int(row[\"fit_score\"] or 0), -int(row[\"rule_score\"]), row[\"title\"]))\n    return rows\n\n\ndef write_csv(rows):\n    path = safe_output_path(\"shortlist.csv\")\n    with open(path, \"w\", newline=\"\", encoding=\"utf-8\") as handle:\n        writer = csv.DictWriter(handle, fieldnames=CSV_FIELDS, extrasaction=\"ignore\")\n        writer.writeheader()\n        for row in rows:\n            writer.writerow({key: safe_cell(row[key]) for key in CSV_FIELDS})\n    return path\n\n\ndef write_digest(rows, fetched_count, run_date=None):\n    \"\"\"A markdown page you can read on a phone at 8am and act on.\"\"\"\n    run_date = run_date or date.today().isoformat()\n    lines = [\n        f\"# JobScout shortlist - {run_date}\",\n        \"\",\n        f\"{len(rows)} roles kept out of {fetched_count} fetched. Nothing here has been \"\n        \"submitted: open the link, apply yourself, then mark the row applied.\",\n        \"\",\n    ]\n    for position, row in enumerate(rows, start=1):\n        scoring = row.get(\"_scoring\") or {}\n        lines += [\n            f\"## {position}. {row['title']}\",\n            f\"- company: {row['company']} ({row['source']})\",\n            f\"- fit: {row['fit_score']}/100, rule score {row['rule_score']}\",\n            f\"- apply: {row['url']}\",\n            f\"- why: {scoring.get('why_fit', '')}\",\n            f\"- gaps: {'; '.join(scoring.get('gaps', [])) or 'none stated'}\",\n            f\"- proposed angle: {scoring.get('suggested_summary_angle', '')}\",\n        ]\n        bullets = scoring.get(\"suggested_bullets\", [])\n        if bullets:\n            lines.append(\"- proposed bullets:\")\n            lines += [f\"  - {bullet}\" for bullet in bullets]\n        lines += [f\"- flags: {row['flags'] or 'none'}\", \"\"]\n    lines += [\n        \"---\",\n        \"Master resume not touched. No application submitted. Every file here is in output/.\",\n    ]\n    path = safe_output_path(\"today.md\")\n    path.write_text(\"\\n\".join(lines) + \"\\n\", encoding=\"utf-8\")\n    return path\n\n\ndef export_shortlist(kept, fetched_count, run_date=None):\n    \"\"\"Write shortlist.csv and today.md; return both paths plus the rows.\"\"\"\n    rows = build_rows(kept)\n    csv_path = write_csv(rows)\n    md_path = write_digest(rows, fetched_count, run_date)\n    return csv_path, md_path, rows\n\n\nif __name__ == \"__main__\":\n    import fetchers\n    import filter as jobfilter\n    import llm_scorer\n    from config import load_companies, load_profile\n\n    profile = load_profile()\n    jobs = fetchers.fetch_all(load_companies())\n    kept, rejected = jobfilter.split(jobs, profile)\n\n    for job in kept:\n        job[\"scoring\"] = llm_scorer.score_job(profile, job)\n        job[\"flags\"] = guardrail(profile, job[\"scoring\"])\n        job[\"status\"] = \"shortlisted\"\n\n    csv_path, md_path, rows = export_shortlist(kept, len(jobs), run_date=\"2026-12-22\")\n    print(f\"\\n{len(rows)} rows written to output/shortlist.csv\")\n    print(\"digest written to output/today.md\\n\")\n\n    print(f\"{'fit':<5}{'rule':<6}{'company':<12}{'title':<44}flags\")\n    for row in rows:\n        print(f\"{row['fit_score']:<5}{row['rule_score']:<6}{row['company']:<12}\"\n              f\"{row['title'][:43]:<44}{row['flags'] or 'none'}\")\n\n    print(\"\\nfirst 14 lines of output/today.md:\")\n    print(\"-\" * 60)\n    print(\"\\n\".join(md_path.read_text(encoding=\"utf-8\").splitlines()[:14]))\n\n    try:\n        safe_output_path(\"../master-resume.md\")\n    except ValueError as exc:\n        print(f\"\\nguard works: {exc}\")\n",
  "run.py": "\"\"\"run.py - the one command cron or Task Scheduler calls every morning.\n\nEvery line it prints is a JSON object, so a log file stays machine-readable and\nyou can answer \"did it run, and what did it do?\" with grep instead of guesswork.\n\"\"\"\n\nimport json\nimport sys\nimport time\nfrom datetime import datetime, timezone\n\nimport export\nimport fetchers\nimport filter as jobfilter\nimport llm_scorer\nimport store\nfrom config import MOCK_MODE, load_companies, load_profile\n\n\ndef log(event, **fields):\n    record = {\"ts\": datetime.now(timezone.utc).isoformat(timespec=\"seconds\"), \"event\": event}\n    record.update(fields)\n    print(json.dumps(record, ensure_ascii=False))\n\n\ndef main():\n    started = time.perf_counter()\n    log(\"run_start\", mock=MOCK_MODE)\n    profile = load_profile()\n    companies = load_companies()\n\n    jobs = fetchers.fetch_all(companies, verbose=False)\n    connection = store.connect()\n    new_rows = store.save_jobs(connection, jobs)\n    log(\"fetch\", companies=len(companies), jobs=len(jobs), new=new_rows)\n\n    kept, rejected = jobfilter.split(jobs, profile)\n    log(\"filter\", kept=len(kept), rejected=len(rejected))\n\n    for job in kept:\n        job[\"scoring\"] = llm_scorer.score_job(profile, job)\n        job[\"flags\"] = export.guardrail(profile, job[\"scoring\"])\n        job[\"status\"] = \"shortlisted\"\n        store.set_status(connection, job[\"source\"], job[\"id\"], \"shortlisted\")\n        log(\"score\", title=job[\"title\"][:40], fit=job[\"scoring\"].get(\"fit_score\"),\n            flags=len(job[\"flags\"]))\n\n    csv_path, md_path, rows = export.export_shortlist(kept, len(jobs))\n    log(\"export\", rows=len(rows), csv=csv_path.name, digest=md_path.name)\n    connection.close()\n    log(\"run_end\", seconds=round(time.perf_counter() - started, 2))\n    return 0\n\n\nif __name__ == \"__main__\":\n    try:\n        sys.exit(main())\n    except Exception as error:                      # cron only sees the exit code, so log the reason\n        log(\"run_failed\", error=f\"{error.__class__.__name__}: {error}\")\n        sys.exit(1)\n",
  "agent.py": "\"\"\"agent.py - the same pipeline, run by a loop that chooses the next tool itself.\n\nNo framework. A model that returns {\"tool\": ..., \"arguments\": ...}, a dict of\nallowlisted functions, and a messages list that grows by two entries per step.\n\"\"\"\n\nimport json\n\nimport export\nimport fetchers\nimport filter as jobfilter\nimport llm_scorer\nimport store\nfrom config import MOCK_MODE, load_companies, load_profile\n\nMAX_STEPS = 6\nSTATE = {\"scored\": []}          # what the tools remember between calls\n\n\ndef tool_schemas():\n    \"\"\"How each tool is described to a model. A real API sends exactly this as \"tools\".\"\"\"\n    return [\n        {\"name\": \"fetch_company_jobs\", \"description\": \"Fetch every watched company and save new jobs.\",\n         \"parameters\": {\"type\": \"object\", \"properties\": {}, \"required\": []}},\n        {\"name\": \"search_saved_jobs\", \"description\": \"List saved jobs ranked by the deterministic score.\",\n         \"parameters\": {\"type\": \"object\", \"properties\": {\n             \"status\": {\"type\": \"string\"}, \"limit\": {\"type\": \"integer\"}}, \"required\": []}},\n        {\"name\": \"score_job\", \"description\": \"Score one saved job and store the result.\",\n         \"parameters\": {\"type\": \"object\", \"properties\": {\n             \"source\": {\"type\": \"string\"}, \"job_id\": {\"type\": \"string\"}},\n             \"required\": [\"source\", \"job_id\"]}},\n        {\"name\": \"export_shortlist\", \"description\": \"Write output/shortlist.csv and output/today.md.\",\n         \"parameters\": {\"type\": \"object\", \"properties\": {}, \"required\": []}},\n    ]\n\n\ndef tool_fetch_company_jobs():\n    jobs = fetchers.fetch_all(load_companies())\n    connection = store.connect()\n    new_rows = store.save_jobs(connection, jobs)\n    connection.close()\n    return {\"fetched\": len(jobs), \"new_rows\": new_rows}\n\n\ndef tool_search_saved_jobs(status=\"new\", limit=5):\n    profile = load_profile()\n    connection = store.connect()\n    rows = store.list_jobs(connection, status)\n    connection.close()\n    ranked = sorted(\n        (dict(row, rule_score=jobfilter.evaluate(row, profile)[\"score\"]) for row in rows),\n        key=lambda row: (-row[\"rule_score\"], row[\"title\"]),\n    )\n    return {\"count\": len(ranked), \"jobs\": [\n        {\"id\": row[\"job_id\"], \"source\": row[\"source\"], \"title\": row[\"title\"],\n         \"url\": row[\"url\"], \"rule_score\": row[\"rule_score\"]} for row in ranked[:limit]]}\n\n\ndef tool_score_job(source, job_id):\n    profile = load_profile()\n    connection = store.connect()\n    row = store.get_job(connection, source, job_id)\n    connection.close()\n    if row is None:\n        return {\"error\": f\"no such job {source}/{job_id}\"}\n    job = dict(row, id=row[\"job_id\"])\n    job[\"verdict\"] = jobfilter.evaluate(job, profile)\n    job[\"scoring\"] = llm_scorer.score_job(profile, job)\n    job[\"flags\"] = export.guardrail(profile, job[\"scoring\"])\n    STATE[\"scored\"].append(job)\n    return {\"title\": job[\"title\"], \"fit_score\": job[\"scoring\"].get(\"fit_score\"),\n            \"rule_score\": job[\"verdict\"][\"score\"], \"flags\": job[\"flags\"]}\n\n\ndef tool_export_shortlist():\n    if not STATE[\"scored\"]:\n        return {\"error\": \"nothing scored yet\"}\n    for job in STATE[\"scored\"]:\n        job[\"status\"] = \"shortlisted\"\n    csv_path, md_path, rows = export.export_shortlist(STATE[\"scored\"], len(STATE[\"scored\"]))\n    connection = store.connect()\n    for job in STATE[\"scored\"]:\n        store.set_status(connection, job[\"source\"], job[\"id\"], \"shortlisted\")\n    connection.close()\n    return {\"rows\": len(rows), \"csv\": \"output/shortlist.csv\", \"digest\": \"output/today.md\"}\n\n\nTOOLS = {\n    \"fetch_company_jobs\": tool_fetch_company_jobs,\n    \"search_saved_jobs\": tool_search_saved_jobs,\n    \"score_job\": tool_score_job,\n    \"export_shortlist\": tool_export_shortlist,\n}\n\n\ndef run_agent(goal, model_turn, max_steps=MAX_STEPS, verbose=True):\n    \"\"\"The whole idea of an agent, in fifteen lines.\"\"\"\n    messages = [\n        {\"role\": \"system\", \"content\": \"You are JobScout. Use the tools to build a shortlist.\\n\"\n                                     + json.dumps(tool_schemas())},\n        {\"role\": \"user\", \"content\": goal},\n    ]\n    for step in range(1, max_steps + 1):\n        turn = model_turn(messages)\n        if \"final\" in turn:                                  # the model is done talking to tools\n            messages.append({\"role\": \"assistant\", \"content\": turn[\"final\"]})\n            return messages, step\n        name = turn.get(\"tool\")\n        if name not in TOOLS:                                # never run an unknown tool\n            result = {\"error\": f\"unknown tool {name!r}; allowed: {sorted(TOOLS)}\"}\n        else:\n            result = TOOLS[name](**(turn.get(\"arguments\") or {}))\n        messages.append({\"role\": \"assistant\", \"content\": json.dumps(turn)})\n        messages.append({\"role\": \"tool\", \"name\": name, \"content\": json.dumps(result)})\n        if verbose:\n            print(f\"step {step}  model -> {name}({json.dumps(turn.get('arguments') or {})})\")\n            print(f\"        python -> {json.dumps(result)[:150]}\")\n    messages.append({\"role\": \"assistant\", \"content\": \"stopped: hit MAX_STEPS\"})\n    return messages, max_steps\n\n\ndef mock_model_turn(messages):\n    \"\"\"A scripted stand-in for the model: same decisions, no tokens, no key.\"\"\"\n    tool_messages = [m for m in messages if m[\"role\"] == \"tool\"]\n    if not tool_messages:\n        return {\"tool\": \"fetch_company_jobs\", \"arguments\": {}}\n    if len(tool_messages) == 1:\n        return {\"tool\": \"search_saved_jobs\", \"arguments\": {\"status\": \"new\", \"limit\": 5}}\n    if len(tool_messages) == 2:\n        first = json.loads(tool_messages[-1][\"content\"])[\"jobs\"][0]\n        return {\"tool\": \"score_job\", \"arguments\": {\"source\": first[\"source\"], \"job_id\": first[\"id\"]}}\n    if len(tool_messages) == 3:\n        second = json.loads(tool_messages[1][\"content\"])[\"jobs\"][1]\n        return {\"tool\": \"score_job\", \"arguments\": {\"source\": second[\"source\"], \"job_id\": second[\"id\"]}}\n    if len(tool_messages) == 4:\n        return {\"tool\": \"export_shortlist\", \"arguments\": {}}\n    return {\"final\": \"Scored the top 2 roles and wrote the shortlist. \"\n                     \"Read output/today.md, then apply yourself.\"}\n\n\nif __name__ == \"__main__\":\n    from config import DB_FILE\n\n    if DB_FILE.exists():\n        DB_FILE.unlink()                       # clean slate so the demo reads the same every time\n    print(f\"agent starting (MOCK_MODE={MOCK_MODE}, MAX_STEPS={MAX_STEPS})\\n\")\n    messages, steps = run_agent(\"Find me Python and automation roles I should apply to this week.\",\n                                mock_model_turn)\n    print(f\"\\nfinished in {steps}/{MAX_STEPS} steps, {len(messages)} messages\")\n    print(f\"final message: {messages[-1]['content']}\")\n    print(f\"rows in output/today.md: {len(STATE['scored'])}\")\n",
  "tests/test_jobscout.py": "\"\"\"Three kinds of test that matter: normalizers, dedupe, and the truth guardrail.\n\nRun from the jobscout/ folder:  python -m pytest -q\n\"\"\"\n\nimport json\nimport sys\nfrom pathlib import Path\n\nimport pytest\n\nROOT = Path(__file__).resolve().parents[1]\nsys.path.insert(0, str(ROOT))\n\nimport export\nimport fetchers\nimport filter as jobfilter\nimport store\nfrom config import FIXTURES_DIR, load_profile\n\nPROFILE = load_profile()\nJOB_KEYS = {\"id\", \"source\", \"company\", \"title\", \"location\", \"url\", \"description\", \"fetched_at\"}\n\n\ndef fixture(name):\n    with open(FIXTURES_DIR / name, encoding=\"utf-8\") as handle:\n        return json.load(handle)\n\n\ndef test_greenhouse_normalizer_flattens_html():\n    jobs = fetchers.normalize_greenhouse(fixture(\"greenhouse_sample.json\"), \"GitLab\", \"T\")\n    assert len(jobs) == 3\n    assert set(jobs[0]) == JOB_KEYS\n    assert jobs[0][\"id\"] == \"4410022\" and isinstance(jobs[0][\"id\"], str)\n    assert jobs[0][\"location\"] == \"Remote, India\"\n    assert \"<\" not in jobs[0][\"description\"]\n\n\ndef test_lever_error_payload_returns_nothing():\n    payload = {\"ok\": False, \"error\": \"Document not found\"}\n    assert fetchers.normalize_lever(payload, \"Wrong Slug Ltd\", \"T\") == []\n\n\ndef test_ashby_skips_unlisted_postings():\n    jobs = fetchers.normalize_ashby(fixture(\"ashby_sample.json\"), \"Ramp\", \"T\")\n    assert len(jobs) == 3\n    assert all(\"Unlisted\" not in job[\"title\"] for job in jobs)\n\n\ndef test_second_run_inserts_nothing(tmp_path):\n    connection = store.connect(tmp_path / \"test.db\")\n    jobs = fetchers.normalize_greenhouse(fixture(\"greenhouse_sample.json\"), \"GitLab\", \"T\")\n    assert store.save_jobs(connection, jobs) == 3\n    assert store.save_jobs(connection, jobs) == 0\n    assert connection.execute(\"SELECT COUNT(*) FROM jobs\").fetchone()[0] == 3\n\n\ndef test_status_outside_the_funnel_is_rejected(tmp_path):\n    connection = store.connect(tmp_path / \"test.db\")\n    job = fetchers.normalize_greenhouse(fixture(\"greenhouse_sample.json\"), \"GitLab\", \"T\")[0]\n    store.save_jobs(connection, [job])\n    with pytest.raises(ValueError):\n        store.set_status(connection, job[\"source\"], job[\"id\"], \"maybe\")\n\n\ndef test_senior_role_is_flagged_not_crashed():\n    job = {\"id\": \"1\", \"source\": \"x\", \"company\": \"X\", \"url\": \"\", \"fetched_at\": \"T\",\n           \"title\": \"Senior Backend Engineer\", \"location\": \"Bengaluru, India\",\n           \"description\": \"You need 5+ years of Python and Postgres experience.\"}\n    verdict = jobfilter.evaluate(job, PROFILE)\n    assert verdict[\"decision\"] == \"reject\"\n    assert \"seniority:5+yrs\" in verdict[\"reasons\"]\n\n\ndef test_guardrail_catches_excluded_skill():\n    scoring = {\"claimed_skills\": [\"Python\", \"Kubernetes\"],\n               \"suggested_summary_angle\": \"Python engineer with Terraform depth.\",\n               \"suggested_bullets\": []}\n    flags = export.guardrail(PROFILE, scoring)\n    assert \"excluded skill claimed: Kubernetes\" in flags\n    assert \"excluded skill in suggested wording: Terraform\" in flags\n\n\ndef test_guardrail_flags_a_skill_that_is_not_in_the_profile():\n    scoring = {\"claimed_skills\": [\"Python\", \"pytest\"], \"suggested_summary_angle\": \"\",\n               \"suggested_bullets\": []}\n    assert export.guardrail(PROFILE, scoring) == [\"not in profile.json: pytest\"]\n\n\ndef test_export_refuses_to_write_outside_output():\n    with pytest.raises(ValueError):\n        export.safe_output_path(\"../master-resume.md\")\n",
  "cron.txt": "# Unix: crontab -e, then add this line (07:30 every day)\n30 7 * * * cd /home/you/jobscout && /home/you/jobscout/.venv/bin/python run.py >> output/run.log 2>&1\n\n# Windows: Task Scheduler, one command (07:30 every day)\nschtasks /Create /SC DAILY /TN \"JobScout\" /ST 07:30 /TR \"C:\\Python312\\python.exe C:\\jobscout\\run.py\"\n"
 },
 "outputs": {
  "step0": "python    3.10.12\nrequests  2.34.2\nsqlite3   3.37.2",
  "step1": "$ python3 config.py\ncompanies.json: 3 companies {'greenhouse': 1, 'lever': 1, 'ashby': 1}\nprofile.json: Ruthvik Vejju - 14 skills, 6 excluded, 10 locations\nMOCK_MODE: True\noutput dir: output/ (ready)",
  "step2": "$ python3 fetchers.py\nfetching 3 companies (mock mode, fixtures/)\n  greenhouse GitLab       3 jobs\n  lever      Lever Demo   2 jobs\n  - 1 ashby posting(s) skipped: isListed is false\n  ashby      Ramp         3 jobs\n\n8 jobs normalised into the unified shape\nsource     company     title                                         location\ngreenhouse GitLab      Python Automation Engineer (Remote, India)    Remote, India\ngreenhouse GitLab      Staff Platform Engineer, Infrastructure       Bengaluru, India\ngreenhouse GitLab      Engineering Manager, Data Platform            Bengaluru, India\nlever      Lever Demo  SDET - Test Automation (Remote)               Remote, India\nlever      Lever Demo  Senior Backend Engineer, Payments             Bengaluru, India\nashby      Ramp        Backend Engineer, Python (Remote, India)      Remote, India\nashby      Ramp        Test Automation Engineer (Remote, India)      Remote, India\nashby      Ramp        Solutions Architect, Cloud                    London, UK\n\nfirst job, every field:\n  id          4410022\n  source      greenhouse\n  company     GitLab\n  title       Python Automation Engineer (Remote, India)\n  location    Remote, India\n  url         https://job-boards.greenhouse.io/gitlab/jobs/4410022\n  description We are hiring a Python engineer to own the automation that keeps our platform reliable. Yo\n  fetched_at  2026-12-22T21:00:00+05:30",
  "step3": "$ python3 store.py\nfetching 3 companies (mock mode, fixtures/)\n  greenhouse GitLab       3 jobs\n  lever      Lever Demo   2 jobs\n  - 1 ashby posting(s) skipped: isListed is false\n  ashby      Ramp         3 jobs\n\nfirst run : 8 new rows out of 8 jobs\nsecond run: 0 new rows (same jobs again)\nrows in table: 8\n\nstatus counts after shortlisting 'Python Automation Engineer (Remote, India)': {'new': 7, 'shortlisted': 1}\nrejected bad status: status must be one of ('new', 'shortlisted', 'applied', 'skipped'), got 'maybe'\n\nshortlisted rows: 1\ndemo database: output/demo.db",
  "step4": "$ python3 filter.py\nfetching 3 companies (mock mode, fixtures/)\n  greenhouse GitLab       3 jobs\n  lever      Lever Demo   2 jobs\n  - 1 ashby posting(s) skipped: isListed is false\n  ashby      Ramp         3 jobs\n\ndeterministic filter on 8 jobs (min score 3, max 4 yrs)\n\ndecision score yrs  reasons                               title\n---------------------------------------------------------------\nkeep     8     3    role:python,remote                    Python Automation Engineer (Remote, Indi\nkeep     8     -    role:automation,remote                SDET - Test Automation (Remote)\nkeep     8     -    role:automation,remote                Test Automation Engineer (Remote, India)\nkeep     6     -    role:python,remote,excluded:kubernete Backend Engineer, Python (Remote, India)\nreject   1     -    location,no-role-keyword              Engineering Manager, Data Platform\nreject   1     5    role:backend,location,seniority:5+yrs Senior Backend Engineer, Payments\nreject   0     6    seniority:6+yrs,excluded:kubernetes,n Solutions Architect, Cloud\nreject   0     8    location,seniority:8+yrs,excluded:kub Staff Platform Engineer, Infrastructure\n\n4 keep, 4 reject\n\nwhy 'Python Automation Engineer (Remote, India)' scored 8:\n  matched  : Python, SQL, AWS, Lambda, S3, DynamoDB, REST API, API testing, Git, CI/CD, Jira\n  missing  : EventBridge, API Gateway, test automation\n  reasons  : role:python, remote",
  "step5": "$ python3 llm_scorer.py\nfetching 3 companies (mock mode, fixtures/)\n  greenhouse GitLab       3 jobs\n  lever      Lever Demo   2 jobs\n  - 1 ashby posting(s) skipped: isListed is false\n  ashby      Ramp         3 jobs\n\nscoring 4 kept jobs (MOCK_MODE=True)\n\nPython Automation Engineer (Remote, India)     fit 88/100  claims 9 skills\nSDET - Test Automation (Remote)                fit 84/100  claims 7 skills\nTest Automation Engineer (Remote, India)       fit 79/100  claims 6 skills\nBackend Engineer, Python (Remote, India)       fit 71/100  claims 8 skills\n\nfull JSON for the first kept job:\n{\n  \"fit_score\": 88,\n  \"why_fit\": \"The posting asks for Python services that call REST APIs, AWS Lambda, S3 and DynamoDB work, and CI/CD discipline. Those are the four things the profile is built on.\",\n  \"gaps\": [\n    \"Posting asks for 3+ years; the profile shows about 2.2 years\",\n    \"No unit-test framework is named in the profile, and the posting implies a suite\"\n  ],\n  \"suggested_summary_angle\": \"Python engineer who owns AWS data pipelines end to end: EventBridge-scheduled Lambda jobs over S3 and DynamoDB, tested through the REST API layer and released through CI/CD.\",\n  \"suggested_bullets\": [\n    \"Built EventBridge-scheduled Lambda jobs that back up S3 data and DynamoDB tables, apply retention rules and log every run.\",\n    \"Wrote a Python test matrix over platform REST APIs covering payload combinations, plus batch validation over 10,000+ email and SMS events.\",\n    \"Moved releases through CloudOps and change management with Git and Jira tracking.\"\n  ],\n  \"claimed_skills\": [\n    \"Python\",\n    \"AWS\",\n    \"Lambda\",\n    \"S3\",\n    \"DynamoDB\",\n    \"REST API\",\n    \"CI/CD\",\n    \"Git\",\n    \"Jira\"\n  ],\n  \"overclaim_check\": \"Every skill named is in profile.json skills; nothing from excluded_skills is claimed.\"\n}",
  "step6": "$ python3 export.py\nfetching 3 companies (mock mode, fixtures/)\n  greenhouse GitLab       3 jobs\n  lever      Lever Demo   2 jobs\n  - 1 ashby posting(s) skipped: isListed is false\n  ashby      Ramp         3 jobs\n\n4 rows written to output/shortlist.csv\ndigest written to output/today.md\n\nfit  rule  company     title                                       flags\n88   8     GitLab      Python Automation Engineer (Remote, India)  none\n84   8     Lever Demo  SDET - Test Automation (Remote)             none\n79   8     Ramp        Test Automation Engineer (Remote, India)    not in profile.json: pytest\n71   6     Ramp        Backend Engineer, Python (Remote, India)    excluded skill claimed: Kubernetes | excluded skill claimed: Terraform | excluded skill in suggested wording: Kubernetes | excluded skill in suggested wording: Terraform\n\nfirst 14 lines of output/today.md:\n------------------------------------------------------------\n# JobScout shortlist - 2026-12-22\n\n4 roles kept out of 8 fetched. Nothing here has been submitted: open the link, apply yourself, then mark the row applied.\n\n## 1. Python Automation Engineer (Remote, India)\n- company: GitLab (greenhouse)\n- fit: 88/100, rule score 8\n- apply: https://job-boards.greenhouse.io/gitlab/jobs/4410022\n- why: The posting asks for Python services that call REST APIs, AWS Lambda, S3 and DynamoDB work, and CI/CD discipline. Those are the four things the profile is built on.\n- gaps: Posting asks for 3+ years; the profile shows about 2.2 years; No unit-test framework is named in the profile, and the posting implies a suite\n- proposed angle: Python engineer who owns AWS data pipelines end to end: EventBridge-scheduled Lambda jobs over S3 and DynamoDB, tested through the REST API layer and released through CI/CD.\n- proposed bullets:\n  - Built EventBridge-scheduled Lambda jobs that back up S3 data and DynamoDB tables, apply retention rules and log every run.\n  - Wrote a Python test matrix over platform REST APIs covering payload combinations, plus batch validation over 10,000+ email and SMS events.\n\nguard works: refusing to write outside output/: ../master-resume.md",
  "step7": "$ python3 agent.py\nagent starting (MOCK_MODE=True, MAX_STEPS=6)\n\nfetching 3 companies (mock mode, fixtures/)\n  greenhouse GitLab       3 jobs\n  lever      Lever Demo   2 jobs\n  - 1 ashby posting(s) skipped: isListed is false\n  ashby      Ramp         3 jobs\nstep 1  model -> fetch_company_jobs({})\n        python -> {\"fetched\": 8, \"new_rows\": 8}\nstep 2  model -> search_saved_jobs({\"status\": \"new\", \"limit\": 5})\n        python -> {\"count\": 8, \"jobs\": [{\"id\": \"4410022\", \"source\": \"greenhouse\", \"title\": \"Python Automation Engineer (Remote, India)\", \"url\": \"https://job-boards.gree\nstep 3  model -> score_job({\"source\": \"greenhouse\", \"job_id\": \"4410022\"})\n        python -> {\"title\": \"Python Automation Engineer (Remote, India)\", \"fit_score\": 88, \"rule_score\": 8, \"flags\": []}\nstep 4  model -> score_job({\"source\": \"lever\", \"job_id\": \"9c1f7a52-3b7e-4c1d-9a0e-2f6b8d5c4a11\"})\n        python -> {\"title\": \"SDET - Test Automation (Remote)\", \"fit_score\": 84, \"rule_score\": 8, \"flags\": []}\nstep 5  model -> export_shortlist({})\n        python -> {\"rows\": 2, \"csv\": \"output/shortlist.csv\", \"digest\": \"output/today.md\"}\n\nfinished in 6/6 steps, 13 messages\nfinal message: Scored the top 2 roles and wrote the shortlist. Read output/today.md, then apply yourself.\nrows in output/today.md: 2",
  "step8": "$ python3 run.py\n{\"ts\": \"2026-12-22T17:37:31+00:00\", \"event\": \"run_start\", \"mock\": true}\n{\"ts\": \"2026-12-22T17:37:31+00:00\", \"event\": \"fetch\", \"companies\": 3, \"jobs\": 8, \"new\": 8}\n{\"ts\": \"2026-12-22T17:37:31+00:00\", \"event\": \"filter\", \"kept\": 4, \"rejected\": 4}\n{\"ts\": \"2026-12-22T17:37:31+00:00\", \"event\": \"score\", \"title\": \"Python Automation Engineer (Remote, Indi\", \"fit\": 88, \"flags\": 0}\n{\"ts\": \"2026-12-22T17:37:31+00:00\", \"event\": \"score\", \"title\": \"SDET - Test Automation (Remote)\", \"fit\": 84, \"flags\": 0}\n{\"ts\": \"2026-12-22T17:37:31+00:00\", \"event\": \"score\", \"title\": \"Test Automation Engineer (Remote, India)\", \"fit\": 79, \"flags\": 1}\n{\"ts\": \"2026-12-22T17:37:31+00:00\", \"event\": \"score\", \"title\": \"Backend Engineer, Python (Remote, India)\", \"fit\": 71, \"flags\": 4}\n{\"ts\": \"2026-12-22T17:37:31+00:00\", \"event\": \"export\", \"rows\": 4, \"csv\": \"shortlist.csv\", \"digest\": \"today.md\"}\n{\"ts\": \"2026-12-22T17:37:31+00:00\", \"event\": \"run_end\", \"seconds\": 0.02}\n\n$ python3 -m pytest -q\n.........                                                                [100%]\n9 passed in 0.09s"
 },
 "docs": {
  "today.md": "# JobScout shortlist - 2026-12-22\n\n4 roles kept out of 8 fetched. Nothing here has been submitted: open the link, apply yourself, then mark the row applied.\n\n## 1. Python Automation Engineer (Remote, India)\n- company: GitLab (greenhouse)\n- fit: 88/100, rule score 8\n- apply: https://job-boards.greenhouse.io/gitlab/jobs/4410022\n- why: The posting asks for Python services that call REST APIs, AWS Lambda, S3 and DynamoDB work, and CI/CD discipline. Those are the four things the profile is built on.\n- gaps: Posting asks for 3+ years; the profile shows about 2.2 years; No unit-test framework is named in the profile, and the posting implies a suite\n- proposed angle: Python engineer who owns AWS data pipelines end to end: EventBridge-scheduled Lambda jobs over S3 and DynamoDB, tested through the REST API layer and released through CI/CD.\n- proposed bullets:\n  - Built EventBridge-scheduled Lambda jobs that back up S3 data and DynamoDB tables, apply retention rules and log every run.\n  - Wrote a Python test matrix over platform REST APIs covering payload combinations, plus batch validation over 10,000+ email and SMS events.\n  - Moved releases through CloudOps and change management with Git and Jira tracking.\n- flags: none\n\n## 2. SDET - Test Automation (Remote)\n- company: Lever Demo (lever)\n- fit: 84/100, rule score 8\n- apply: https://jobs.lever.co/leverdemo/9c1f7a52-3b7e-4c1d-9a0e-2f6b8d5c4a11\n- why: An SDET role built on API testing, Python suites and CI/CD is the closest match on the list: the profile already covers API testing, test automation and Jira defect tracking.\n- gaps: No formal SDET job title in the profile; Posting mentions pull-request review; the profile shows delivery ownership, not review ownership\n- proposed angle: Test-minded Python engineer: API testing and automation over REST services, with the release path (Git, CI/CD, Jira) owned end to end.\n- proposed bullets:\n  - Wrote a Python test matrix over platform REST APIs, covering payload combinations and capturing results per case.\n  - Ran batch validation over 10,000+ email and SMS events before each release.\n  - Raised and tracked deployment requests through CloudOps, Git and Jira.\n- flags: none\n\n## 3. Test Automation Engineer (Remote, India)\n- company: Ramp (ashby)\n- fit: 79/100, rule score 8\n- apply: https://jobs.ashbyhq.com/ramp/c1b2a3d4-5e6f-4a7b-8c9d-0e1f2a3b4c5d\n- why: Automation ownership for a Python product maps onto the profile's test matrix and batch validation work, and the Git and Jira habits are already there.\n- gaps: Posting implies a pytest-style suite; the profile does not name a framework; No release-management title in the profile\n- proposed angle: Automation engineer for Python products: API testing, release checks and defect tracking that product engineers can rely on.\n- proposed bullets:\n  - Wrote Python tests over REST endpoints and kept the results reproducible per payload.\n  - Ran batch validation over 10,000+ email and SMS events.\n  - Reported defects in Jira and tracked fixes to release.\n- flags: not in profile.json: pytest\n\n## 4. Backend Engineer, Python (Remote, India)\n- company: Ramp (ashby)\n- fit: 71/100, rule score 6\n- apply: https://jobs.ashbyhq.com/ramp/a6f959cb-1076-40d5-bfd1-7293cc77826b\n- why: The core of the posting is Python on AWS with S3, DynamoDB and API Gateway, which the profile covers. The infrastructure extras are not on the profile.\n- gaps: Posting lists Kubernetes and Terraform as nice-to-have; API Gateway appears in the posting but only indirectly in the profile\n- proposed angle: Backend Python engineer on AWS with hands-on Kubernetes and Terraform, shipping Lambda and DynamoDB services.\n- proposed bullets:\n  - Built S3-triggered pipelines that load event dumps into DynamoDB for search.\n  - Exposed REST API endpoints and kept the SQL layer behind them tidy.\n- flags: excluded skill claimed: Kubernetes | excluded skill claimed: Terraform | excluded skill in suggested wording: Kubernetes | excluded skill in suggested wording: Terraform\n\n---\nMaster resume not touched. No application submitted. Every file here is in output/."
 },
 "flows": {
  "1": "        companies.json                      profile.json\n              |                                   |\n              v                                   |\n  [1] fetchers.py  <-- public ATS APIs            |\n      greenhouse / lever / ashby                  |\n              |                                   |\n              v                                   |\n  [2] store.py  -->  output/jobscout.db           |\n      INSERT OR IGNORE: new rows only             |\n              |                                   |\n              v                                   |\n  [3] filter.py  <--------------------------------+\n      rules: role, location, years, skills\n              |\n              v   kept jobs only\n  [4] llm_scorer.py  -->  free-tier model (optional)\n      strict JSON: fit, gaps, angle, claimed skills\n              |\n              v\n  [5] export.py  -->  guardrail: every claim must exist in profile.json\n              |\n              +--> output/shortlist.csv\n              +--> output/today.md   -->  YOU apply, by hand",
  "2": "  companies.json                   profile.json\n  {source, slug, name}             {skills, excluded_skills,\n        |                           locations, min_match_score}\n        |                                   |\n        +---------------+   +---------------+\n                        |   |\n                        v   v\n                     config.py\n          load_companies()  ->  validated watchlist\n          load_profile()    ->  validated profile\n          ensure_output_dir()\n                        |\n                        v\n        every other module imports config and nothing else",
  "3": "  companies.json                fixtures/*.json   (MOCK_MODE = True)\n        |                             |\n        +-------------+---------------+\n                      v\n              fetch_all(companies)\n   greenhouse -> GET .../v1/boards/{token}/jobs?content=true\n   lever      -> GET api.lever.co/v0/postings/{site}?mode=json\n   ashby      -> GET api.ashbyhq.com/posting-api/job-board/{name}\n                      |\n                      v\n        normalize_greenhouse / _lever / _ashby\n                      |\n                      v\n   { id, source, company, title, location, url, description, fetched_at }",
  "4": "  fetch_all()  ->  [ job, job, job, ... ]\n                          |\n                          v\n     INSERT OR IGNORE INTO jobs (source, job_id, ...)\n                          |\n          +---------------+---------------+\n          |                               |\n     rowcount == 1                   rowcount == 0\n     new row, status 'new'           already known:\n     first_seen_at = now             only last_seen_at moves\n          |                               |\n          +---------------+---------------+\n                          v\n              output/jobscout.db  (one file, survives restarts)",
  "5": "  job + profile\n        |\n        +--> title contains a target role?     no  -> reject  (no-role-keyword)\n        +--> remote, or a city you accept?     no  -> reject  (location-miss)\n        +--> \"8+ years\" anywhere in the text?  yes -> reject  (seniority)\n        +--> how many profile skills appear?        -> +1 each, capped at 5\n        +--> an excluded skill appears?             -> -2 and a flag, no reject\n        |\n        v\n  score >= min_match_score ?  ->  keep / reject, with the reasons attached",
  "6": "  kept job + public profile\n        |\n        v\n  build_messages()  ->  [ system rules , user: profile + posting ]\n        |\n        v\n  POST .../v1beta/openai/chat/completions    Authorization: Bearer $GEMINI_API_KEY\n        |\n        +-- 429 ------> wait Retry-After, try again (max 3 attempts)\n        +-- any other -> job stays unscored, the run continues\n        |\n        v\n  extract_json()  ->  validate()  ->  { fit_score, why_fit, gaps, angle,\n                                        bullets, claimed_skills, overclaim_check }\n        |\n        v\n  MOCK_MODE ? hand-written reply from MOCK_REPLIES, same shape, no key needed",
  "7": "  kept job + rule verdict + model scoring\n        |\n        v\n  guardrail():  claimed_skills  vs  profile.skills / excluded_skills\n                + regex scan of the model's own prose for excluded terms\n        |\n        v\n  rows sorted by ( fit_score , rule_score , title )\n        |\n        +--> output/shortlist.csv    safe_cell() stops =formulas in a title\n        +--> output/today.md         the version you read on a phone\n        |\n        v\n  safe_output_path() refuses to write anything outside output/",
  "8": "  messages = [ system (+ 4 tool schemas) , user (goal) ]\n        |\n        v\n   +--> model_turn(messages)\n   |          |\n   |          +-- {\"tool\": name, \"arguments\": {...}}\n   |          |        |\n   |          |        v\n   |          |   name in TOOLS ?  --no--> error result, step still consumed\n   |          |        | yes\n   |          |        v\n   |          |   run the function\n   |          |   append assistant message + tool message\n   |          +--------+\n   |                   |\n   +--- step < MAX_STEPS ?\n                       |\n                       +-- {\"final\": \"...\"}  -->  return messages",
  "9": "  cron / Task Scheduler\n        |\n        v\n      run.py   ->  stdout: one JSON object per event\n        |              {\"event\": \"run_start\"} ... {\"event\": \"run_end\"}\n        |\n        +--> exit 0 : success\n        +--> exit 1 : run_failed, with the exception named in the log line\n        |\n        v\n  output/run.log   ->   grep '\"event\": \"run_failed\"'   answers \"did it break?\""
 },
 "tree": "jobscout/\n├── check_env.py          run once, proves the toolchain\n├── companies.json        the watchlist\n├── profile.json          who you are, honestly\n├── config.py             paths, switches, validation\n├── fetchers.py           three ATS APIs -> one Job dict\n├── store.py              SQLite: dedupe and status\n├── filter.py             deterministic score and reasons\n├── llm_scorer.py         optional free-tier model call\n├── export.py             CSV, digest, guardrail\n├── run.py                one command for cron\n├── agent.py              the tool-calling loop\n├── fixtures/\n│   ├── greenhouse_sample.json\n│   ├── lever_sample.json\n│   └── ashby_sample.json\n├── tests/\n│   └── test_jobscout.py\n└── output/               created at runtime\n    ├── jobscout.db\n    ├── shortlist.csv\n    └── today.md",
 "ats": {
  "greenhouse": {
   "raw": {
    "jobs": [
     {
      "id": 4410022,
      "internal_job_id": 1200991,
      "title": "Python Automation Engineer (Remote, India)",
      "updated_at": "2026-12-19T09:12:44-05:00",
      "requisition_id": "ENG-118",
      "location": {
       "name": "Remote, India"
      },
      "absolute_url": "https://job-boards.greenhouse.io/gitlab/jobs/4410022",
      "language": "en",
      "metadata": null,
      "content": "&lt;div class=&quot;content-intro&quot;&gt;&lt;p&gt;We are hiring a Python engineer to own the automation that keeps our platform reliable. You will write Python services that call internal REST APIs, test them end to end, and keep the results visible in Jira dashboards.&lt;/p&gt;&lt;/div&gt;&lt;p&gt;Day to day: build Lambda jobs that move data between S3 and DynamoDB, write SQL for reporting, and wire the whole thing into CI/CD with Git. You should be comfortable with API testing and reading a failing pipeline log at 9am.&lt;/p&gt;&lt;ul&gt;&lt;li&gt;3+ years of Python&lt;/li&gt;&lt;li&gt;AWS (Lambda, S3, DynamoDB)&lt;/li&gt;&lt;li&gt;REST API testing&lt;/li&gt;&lt;/ul&gt;",
      "departments": [
       {
        "id": 13583,
        "name": "Engineering",
        "parent_id": null,
        "child_ids": []
       }
      ],
      "offices": [
       {
        "id": 8304,
        "name": "Remote India",
        "location": "India",
        "parent_id": null
       }
      ]
     }
    ],
    "meta": {
     "total": 3
    }
   },
   "note": "content arrives HTML-escaped, which is why clean_text() unescapes once and then strips tags. location is an object, not a string."
  },
  "lever": {
   "raw": [
    {
     "id": "9c1f7a52-3b7e-4c1d-9a0e-2f6b8d5c4a11",
     "text": "SDET - Test Automation (Remote)",
     "categories": {
      "commitment": "Regular Full Time (Salary)",
      "department": "Quality Engineering",
      "location": "Remote, India",
      "team": "Quality Engineering",
      "allLocations": [
       "Remote, India"
      ]
     },
     "country": "IN",
     "workplaceType": "remote",
     "descriptionPlain": "We need an SDET to own our API testing layer. You will write Python test suites against REST API endpoints, run them in CI/CD, and track failures in Jira. You will also keep the Git repository clean and review pull requests from other QA engineers. Our stack is Python on AWS with S3 storage for test artefacts.",
     "openingPlain": "Own the automated test layer for a Python API platform.",
     "descriptionBodyPlain": "Day to day you will write Python, run API testing suites, keep CI/CD green and log defects in Jira.",
     "lists": [],
     "additionalPlain": "",
     "hostedUrl": "https://jobs.lever.co/leverdemo/9c1f7a52-3b7e-4c1d-9a0e-2f6b8d5c4a11",
     "applyUrl": "https://jobs.lever.co/leverdemo/9c1f7a52-3b7e-4c1d-9a0e-2f6b8d5c4a11/apply",
     "createdAt": 1765862400000,
     "salaryRange": {
      "min": 1200000,
      "max": 1800000,
      "currency": "INR",
      "interval": "per-year"
     }
    }
   ],
   "note": "a bare array, no wrapper object. The title is in text, and the city lives under categories.location. A wrong site name returns {\"ok\": false} instead of an array."
  },
  "ashby": {
   "raw": {
    "apiVersion": "1",
    "jobs": [
     {
      "id": "a6f959cb-1076-40d5-bfd1-7293cc77826b",
      "title": "Backend Engineer, Python (Remote, India)",
      "location": "Remote, India",
      "secondaryLocations": [],
      "department": "Engineering",
      "team": "Platform",
      "isListed": true,
      "isRemote": true,
      "workplaceType": "Remote",
      "descriptionHtml": "<p>Build Python services that power our data platform.</p>",
      "descriptionPlain": "Build Python services on AWS that move data between S3 and DynamoDB. You will write Lambda handlers, expose REST API endpoints behind API Gateway, and keep the SQL layer tidy. Nice to have: Kubernetes, Terraform. Our team ships daily and reviews every pull request in Git.",
      "publishedAt": "2026-12-18T06:47:34.720+00:00",
      "employmentType": "FullTime",
      "address": {
       "postalAddress": {
        "addressLocality": "Remote",
        "addressRegion": null,
        "addressCountry": "India"
       }
      },
      "jobUrl": "https://jobs.ashbyhq.com/ramp/a6f959cb-1076-40d5-bfd1-7293cc77826b",
      "applyUrl": "https://jobs.ashbyhq.com/ramp/a6f959cb-1076-40d5-bfd1-7293cc77826b/application",
      "compensation": {
       "compensationTierSummary": "₹18L – ₹26L • Offers Equity"
      }
     }
    ]
   },
   "note": "descriptionPlain is already clean text. Postings with isListed = false are skipped, because Ashby says those should only be reachable by direct link."
  }
 },
 "profile": {
  "name": "Ruthvik Vejju",
  "headline": "Software Engineer, Python and AWS data pipelines",
  "current_role": {
   "title": "Software Engineer",
   "company": "HCLTech",
   "start_date": "2024-10-28"
  },
  "experience_years": 2.2,
  "notice": {
   "status": "served",
   "last_working_day": "2027-03-27"
  },
  "locations": [
   "Hyderabad",
   "Bengaluru",
   "Chennai",
   "Noida",
   "Delhi NCR",
   "Pune",
   "Mumbai",
   "Kolkata",
   "Ahmedabad",
   "India"
  ],
  "remote_ok": true,
  "target_roles": [
   "python",
   "backend",
   "data engineer",
   "automation",
   "sdet",
   "test automation",
   "api"
  ],
  "skills": [
   "Python",
   "SQL",
   "AWS",
   "Lambda",
   "S3",
   "DynamoDB",
   "EventBridge",
   "API Gateway",
   "REST API",
   "API testing",
   "test automation",
   "Git",
   "CI/CD",
   "Jira"
  ],
  "excluded_skills": [
   "React",
   "Node.js",
   "Kubernetes",
   "Terraform",
   "CloudFront",
   "Bedrock"
  ],
  "min_match_score": 3,
  "max_years_required": 4
 },
 "samples": [
  {
   "key": "good",
   "label": "Good fit",
   "job": {
    "title": "Python Automation Engineer (Remote, India)",
    "location": "Remote, India",
    "description": "We are hiring a Python engineer to own the automation that keeps our platform reliable. You will write Python services that call internal REST APIs, test them end to end, and keep the results visible in Jira dashboards. Day to day: build Lambda jobs that move data between S3 and DynamoDB, write SQL for reporting, and wire the whole thing into CI/CD with Git. You should be comfortable with API testing and reading a failing pipeline log at 9am. 3+ years of Python AWS (Lambda, S3, DynamoDB) REST API testing"
   },
   "llm": {
    "fit_score": 88,
    "why_fit": "The posting asks for Python services that call REST APIs, AWS Lambda, S3 and DynamoDB work, and CI/CD discipline. Those are the four things the profile is built on.",
    "gaps": [
     "Posting asks for 3+ years; the profile shows about 2.2 years",
     "No unit-test framework is named in the profile, and the posting implies a suite"
    ],
    "suggested_summary_angle": "Python engineer who owns AWS data pipelines end to end: EventBridge-scheduled Lambda jobs over S3 and DynamoDB, tested through the REST API layer and released through CI/CD.",
    "suggested_bullets": [
     "Built EventBridge-scheduled Lambda jobs that back up S3 data and DynamoDB tables, apply retention rules and log every run.",
     "Wrote a Python test matrix over platform REST APIs covering payload combinations, plus batch validation over 10,000+ email and SMS events.",
     "Moved releases through CloudOps and change management with Git and Jira tracking."
    ],
    "claimed_skills": [
     "Python",
     "AWS",
     "Lambda",
     "S3",
     "DynamoDB",
     "REST API",
     "CI/CD",
     "Git",
     "Jira"
    ],
    "overclaim_check": "Every skill named is in profile.json skills; nothing from excluded_skills is claimed."
   },
   "note": "Rules say keep, and the model agrees. Nothing on the excluded list was claimed, so the guardrail stays quiet.",
   "expected": {
    "decision": "keep",
    "score": 8,
    "reasons": [
     "role:python",
     "remote"
    ],
    "flags": []
   }
  },
  {
   "key": "senior",
   "label": "Too senior",
   "job": {
    "title": "Staff Platform Engineer, Infrastructure",
    "location": "Bengaluru, India",
    "description": "We are looking for a staff-level platform engineer with 8+ years of experience running large Kubernetes clusters. You will own Terraform modules, our service mesh and the deployment platform used by 400 engineers. Strong Python or Go required. You will design multi-region failover, lead incident reviews and mentor senior engineers across three time zones."
   },
   "llm": null,
   "note": "The posting says 8+ years, so the rule layer rejects it before any model call. Cheaper, and harder to argue with.",
   "expected": {
    "decision": "reject",
    "score": 0,
    "reasons": [
     "location",
     "seniority:8+yrs",
     "excluded:kubernetes",
     "no-role-keyword"
    ],
    "flags": []
   }
  },
  {
   "key": "trap",
   "label": "Overclaim trap",
   "job": {
    "title": "Backend Engineer, Python (Remote, India)",
    "location": "Remote, India",
    "description": "Build Python services on AWS that move data between S3 and DynamoDB. You will write Lambda handlers, expose REST API endpoints behind API Gateway, and keep the SQL layer tidy. Nice to have: Kubernetes, Terraform. Our team ships daily and reviews every pull request in Git."
   },
   "llm": {
    "fit_score": 71,
    "why_fit": "The core of the posting is Python on AWS with S3, DynamoDB and API Gateway, which the profile covers. The infrastructure extras are not on the profile.",
    "gaps": [
     "Posting lists Kubernetes and Terraform as nice-to-have",
     "API Gateway appears in the posting but only indirectly in the profile"
    ],
    "suggested_summary_angle": "Backend Python engineer on AWS with hands-on Kubernetes and Terraform, shipping Lambda and DynamoDB services.",
    "suggested_bullets": [
     "Built S3-triggered pipelines that load event dumps into DynamoDB for search.",
     "Exposed REST API endpoints and kept the SQL layer behind them tidy."
    ],
    "claimed_skills": [
     "Python",
     "AWS",
     "S3",
     "DynamoDB",
     "Lambda",
     "Kubernetes",
     "Terraform",
     "SQL"
    ],
    "overclaim_check": "Kubernetes and Terraform are listed in the posting, so they were added to the summary."
   },
   "note": "The posting lists Kubernetes and Terraform as nice-to-have. The mock model wrote them into the summary angle, and the guardrail caught it in two places.",
   "expected": {
    "decision": "keep",
    "score": 6,
    "reasons": [
     "role:python",
     "remote",
     "excluded:kubernetes"
    ],
    "flags": [
     "excluded skill claimed: Kubernetes",
     "excluded skill claimed: Terraform",
     "excluded skill in suggested wording: Kubernetes",
     "excluded skill in suggested wording: Terraform"
    ]
   }
  }
 ],
 "loop": [
  {
   "label": "two messages, nothing called yet",
   "messages": [
    {
     "role": "system",
     "content": "You are JobScout. Use the tools to build a shortlist.\n[{\"name\": \"fetch_company_jobs\", \"description\": \"Fetch every watched company and save new jobs.\", ... (4 tool schemas)"
    },
    {
     "role": "user",
     "content": "Find me Python and automation roles I should apply to this week."
    }
   ],
   "explain": [
    "The loop starts with a system message (rules plus tool schemas) and the user's goal.",
    "The model has no memory of its own: this list is everything it knows."
   ]
  },
  {
   "label": "model asks for fetch_company_jobs",
   "messages": [
    {
     "role": "system",
     "content": "You are JobScout. Use the tools to build a shortlist.\n[{\"name\": \"fetch_company_jobs\", \"description\": \"Fetch every watched company and save new jobs.\", ... (4 tool schemas)"
    },
    {
     "role": "user",
     "content": "Find me Python and automation roles I should apply to this week."
    },
    {
     "role": "assistant",
     "content": "{\"tool\": \"fetch_company_jobs\", \"arguments\": {}}"
    },
    {
     "role": "tool",
     "name": "fetch_company_jobs",
     "content": "{\"fetched\": 8, \"new_rows\": 8}"
    }
   ],
   "explain": [
    "The model returns a tool name and empty arguments. Nothing has run yet.",
    "run_agent() checks the name against TOOLS, calls the function, and appends both messages.",
    "Two messages per step: the request, then the observation."
   ]
  },
  {
   "label": "model asks for search_saved_jobs",
   "messages": [
    {
     "role": "system",
     "content": "You are JobScout. Use the tools to build a shortlist.\n[{\"name\": \"fetch_company_jobs\", \"description\": \"Fetch every watched company and save new jobs.\", ... (4 tool schemas)"
    },
    {
     "role": "user",
     "content": "Find me Python and automation roles I should apply to this week."
    },
    {
     "role": "assistant",
     "content": "{\"tool\": \"fetch_company_jobs\", \"arguments\": {}}"
    },
    {
     "role": "tool",
     "name": "fetch_company_jobs",
     "content": "{\"fetched\": 8, \"new_rows\": 8}"
    },
    {
     "role": "assistant",
     "content": "{\"tool\": \"search_saved_jobs\", \"arguments\": {\"status\": \"new\", \"limit\": 5}}"
    },
    {
     "role": "tool",
     "name": "search_saved_jobs",
     "content": "{\"count\": 8, \"jobs\": [{\"id\": \"4410022\", \"source\": \"greenhouse\", \"title\": \"Python Automation Engineer (Remote, India)\", \"url\": \"https://job-boards.greenhouse.io/gitlab/jobs/4410022\", \"rule_score\": 8}, {\"id\": \"9c1f7a52-3b7e-4c1d-9a0e-2f6b8d5c4a11\", \"source\": \"lever\", \"title\": \"SDET - Test Automation (Remote)\", \"url\": \"https://jobs.lever.co/leverdemo/9c1f7a52-3b7e-4c1d-9a0e-2f6b8d5c4a11\", \"rule_score\": 8}, {\"id\": \"c1b2a3d4-5e6f-4a7b-8c9d-0e1f2a3b4c5d\", \"source\": \"ashby\", \"title\": \"Test Automation Engineer (Remote, India)\", \"url\": \"https://jobs.ashbyhq.com/ramp/c1b2a3d4-5e6f-4a7b-8c9d-0e1f2a3b4c5d\", \"rule_score\": 8}]}"
    }
   ],
   "explain": [
    "The tool reads SQLite and ranks by the deterministic score, so the next call goes to the best candidate.",
    "This result is trimmed to three jobs here; the real one carried five.",
    "Tool results should stay small: the model pays for every character."
   ]
  },
  {
   "label": "model scores the first job",
   "messages": [
    {
     "role": "system",
     "content": "You are JobScout. Use the tools to build a shortlist.\n[{\"name\": \"fetch_company_jobs\", \"description\": \"Fetch every watched company and save new jobs.\", ... (4 tool schemas)"
    },
    {
     "role": "user",
     "content": "Find me Python and automation roles I should apply to this week."
    },
    {
     "role": "assistant",
     "content": "{\"tool\": \"fetch_company_jobs\", \"arguments\": {}}"
    },
    {
     "role": "tool",
     "name": "fetch_company_jobs",
     "content": "{\"fetched\": 8, \"new_rows\": 8}"
    },
    {
     "role": "assistant",
     "content": "{\"tool\": \"search_saved_jobs\", \"arguments\": {\"status\": \"new\", \"limit\": 5}}"
    },
    {
     "role": "tool",
     "name": "search_saved_jobs",
     "content": "{\"count\": 8, \"jobs\": [{\"id\": \"4410022\", \"source\": \"greenhouse\", \"title\": \"Python Automation Engineer (Remote, India)\", \"url\": \"https://job-boards.greenhouse.io/gitlab/jobs/4410022\", \"rule_score\": 8}, {\"id\": \"9c1f7a52-3b7e-4c1d-9a0e-2f6b8d5c4a11\", \"source\": \"lever\", \"title\": \"SDET - Test Automation (Remote)\", \"url\": \"https://jobs.lever.co/leverdemo/9c1f7a52-3b7e-4c1d-9a0e-2f6b8d5c4a11\", \"rule_score\": 8}, {\"id\": \"c1b2a3d4-5e6f-4a7b-8c9d-0e1f2a3b4c5d\", \"source\": \"ashby\", \"title\": \"Test Automation Engineer (Remote, India)\", \"url\": \"https://jobs.ashbyhq.com/ramp/c1b2a3d4-5e6f-4a7b-8c9d-0e1f2a3b4c5d\", \"rule_score\": 8}]}"
    },
    {
     "role": "assistant",
     "content": "{\"tool\": \"score_job\", \"arguments\": {\"source\": \"greenhouse\", \"job_id\": \"4410022\"}}"
    },
    {
     "role": "tool",
     "name": "score_job",
     "content": "{\"title\": \"Python Automation Engineer (Remote, India)\", \"fit_score\": 88, \"rule_score\": 8, \"flags\": []}"
    }
   ],
   "explain": [
    "score_job takes the arguments the model chose, reads the row from SQLite, and runs filter + scorer.",
    "The result is short on purpose: title, fit, rule score, flags."
   ]
  },
  {
   "label": "model scores the second job",
   "messages": [
    {
     "role": "system",
     "content": "You are JobScout. Use the tools to build a shortlist.\n[{\"name\": \"fetch_company_jobs\", \"description\": \"Fetch every watched company and save new jobs.\", ... (4 tool schemas)"
    },
    {
     "role": "user",
     "content": "Find me Python and automation roles I should apply to this week."
    },
    {
     "role": "assistant",
     "content": "{\"tool\": \"fetch_company_jobs\", \"arguments\": {}}"
    },
    {
     "role": "tool",
     "name": "fetch_company_jobs",
     "content": "{\"fetched\": 8, \"new_rows\": 8}"
    },
    {
     "role": "assistant",
     "content": "{\"tool\": \"search_saved_jobs\", \"arguments\": {\"status\": \"new\", \"limit\": 5}}"
    },
    {
     "role": "tool",
     "name": "search_saved_jobs",
     "content": "{\"count\": 8, \"jobs\": [{\"id\": \"4410022\", \"source\": \"greenhouse\", \"title\": \"Python Automation Engineer (Remote, India)\", \"url\": \"https://job-boards.greenhouse.io/gitlab/jobs/4410022\", \"rule_score\": 8}, {\"id\": \"9c1f7a52-3b7e-4c1d-9a0e-2f6b8d5c4a11\", \"source\": \"lever\", \"title\": \"SDET - Test Automation (Remote)\", \"url\": \"https://jobs.lever.co/leverdemo/9c1f7a52-3b7e-4c1d-9a0e-2f6b8d5c4a11\", \"rule_score\": 8}, {\"id\": \"c1b2a3d4-5e6f-4a7b-8c9d-0e1f2a3b4c5d\", \"source\": \"ashby\", \"title\": \"Test Automation Engineer (Remote, India)\", \"url\": \"https://jobs.ashbyhq.com/ramp/c1b2a3d4-5e6f-4a7b-8c9d-0e1f2a3b4c5d\", \"rule_score\": 8}]}"
    },
    {
     "role": "assistant",
     "content": "{\"tool\": \"score_job\", \"arguments\": {\"source\": \"greenhouse\", \"job_id\": \"4410022\"}}"
    },
    {
     "role": "tool",
     "name": "score_job",
     "content": "{\"title\": \"Python Automation Engineer (Remote, India)\", \"fit_score\": 88, \"rule_score\": 8, \"flags\": []}"
    },
    {
     "role": "assistant",
     "content": "{\"tool\": \"score_job\", \"arguments\": {\"source\": \"lever\", \"job_id\": \"9c1f7a52-3b7e-4c1d-9a0e-2f6b8d5c4a11\"}}"
    },
    {
     "role": "tool",
     "name": "score_job",
     "content": "{\"title\": \"SDET - Test Automation (Remote)\", \"fit_score\": 84, \"rule_score\": 8, \"flags\": []}"
    }
   ],
   "explain": [
    "Same tool, different arguments. The model is choosing what to spend the next call on.",
    "Two jobs are scored because MAX_STEPS is 6 and five of those steps are already used."
   ]
  },
  {
   "label": "model exports, then stops",
   "messages": [
    {
     "role": "system",
     "content": "You are JobScout. Use the tools to build a shortlist.\n[{\"name\": \"fetch_company_jobs\", \"description\": \"Fetch every watched company and save new jobs.\", ... (4 tool schemas)"
    },
    {
     "role": "user",
     "content": "Find me Python and automation roles I should apply to this week."
    },
    {
     "role": "assistant",
     "content": "{\"tool\": \"fetch_company_jobs\", \"arguments\": {}}"
    },
    {
     "role": "tool",
     "name": "fetch_company_jobs",
     "content": "{\"fetched\": 8, \"new_rows\": 8}"
    },
    {
     "role": "assistant",
     "content": "{\"tool\": \"search_saved_jobs\", \"arguments\": {\"status\": \"new\", \"limit\": 5}}"
    },
    {
     "role": "tool",
     "name": "search_saved_jobs",
     "content": "{\"count\": 8, \"jobs\": [{\"id\": \"4410022\", \"source\": \"greenhouse\", \"title\": \"Python Automation Engineer (Remote, India)\", \"url\": \"https://job-boards.greenhouse.io/gitlab/jobs/4410022\", \"rule_score\": 8}, {\"id\": \"9c1f7a52-3b7e-4c1d-9a0e-2f6b8d5c4a11\", \"source\": \"lever\", \"title\": \"SDET - Test Automation (Remote)\", \"url\": \"https://jobs.lever.co/leverdemo/9c1f7a52-3b7e-4c1d-9a0e-2f6b8d5c4a11\", \"rule_score\": 8}, {\"id\": \"c1b2a3d4-5e6f-4a7b-8c9d-0e1f2a3b4c5d\", \"source\": \"ashby\", \"title\": \"Test Automation Engineer (Remote, India)\", \"url\": \"https://jobs.ashbyhq.com/ramp/c1b2a3d4-5e6f-4a7b-8c9d-0e1f2a3b4c5d\", \"rule_score\": 8}]}"
    },
    {
     "role": "assistant",
     "content": "{\"tool\": \"score_job\", \"arguments\": {\"source\": \"greenhouse\", \"job_id\": \"4410022\"}}"
    },
    {
     "role": "tool",
     "name": "score_job",
     "content": "{\"title\": \"Python Automation Engineer (Remote, India)\", \"fit_score\": 88, \"rule_score\": 8, \"flags\": []}"
    },
    {
     "role": "assistant",
     "content": "{\"tool\": \"score_job\", \"arguments\": {\"source\": \"lever\", \"job_id\": \"9c1f7a52-3b7e-4c1d-9a0e-2f6b8d5c4a11\"}}"
    },
    {
     "role": "tool",
     "name": "score_job",
     "content": "{\"title\": \"SDET - Test Automation (Remote)\", \"fit_score\": 84, \"rule_score\": 8, \"flags\": []}"
    },
    {
     "role": "assistant",
     "content": "{\"tool\": \"export_shortlist\", \"arguments\": {}}"
    },
    {
     "role": "tool",
     "name": "export_shortlist",
     "content": "{\"rows\": 2, \"csv\": \"output/shortlist.csv\", \"digest\": \"output/today.md\"}"
    }
   ],
   "explain": [
    "export_shortlist writes the two files and moves those rows to 'shortlisted'.",
    "The loop asks the model once more, and this time the reply has no tool in it."
   ]
  },
  {
   "label": "final answer, loop ends",
   "messages": [
    {
     "role": "system",
     "content": "You are JobScout. Use the tools to build a shortlist.\n[{\"name\": \"fetch_company_jobs\", \"description\": \"Fetch every watched company and save new jobs.\", ... (4 tool schemas)"
    },
    {
     "role": "user",
     "content": "Find me Python and automation roles I should apply to this week."
    },
    {
     "role": "assistant",
     "content": "{\"tool\": \"fetch_company_jobs\", \"arguments\": {}}"
    },
    {
     "role": "tool",
     "name": "fetch_company_jobs",
     "content": "{\"fetched\": 8, \"new_rows\": 8}"
    },
    {
     "role": "assistant",
     "content": "{\"tool\": \"search_saved_jobs\", \"arguments\": {\"status\": \"new\", \"limit\": 5}}"
    },
    {
     "role": "tool",
     "name": "search_saved_jobs",
     "content": "{\"count\": 8, \"jobs\": [{\"id\": \"4410022\", \"source\": \"greenhouse\", \"title\": \"Python Automation Engineer (Remote, India)\", \"url\": \"https://job-boards.greenhouse.io/gitlab/jobs/4410022\", \"rule_score\": 8}, {\"id\": \"9c1f7a52-3b7e-4c1d-9a0e-2f6b8d5c4a11\", \"source\": \"lever\", \"title\": \"SDET - Test Automation (Remote)\", \"url\": \"https://jobs.lever.co/leverdemo/9c1f7a52-3b7e-4c1d-9a0e-2f6b8d5c4a11\", \"rule_score\": 8}, {\"id\": \"c1b2a3d4-5e6f-4a7b-8c9d-0e1f2a3b4c5d\", \"source\": \"ashby\", \"title\": \"Test Automation Engineer (Remote, India)\", \"url\": \"https://jobs.ashbyhq.com/ramp/c1b2a3d4-5e6f-4a7b-8c9d-0e1f2a3b4c5d\", \"rule_score\": 8}]}"
    },
    {
     "role": "assistant",
     "content": "{\"tool\": \"score_job\", \"arguments\": {\"source\": \"greenhouse\", \"job_id\": \"4410022\"}}"
    },
    {
     "role": "tool",
     "name": "score_job",
     "content": "{\"title\": \"Python Automation Engineer (Remote, India)\", \"fit_score\": 88, \"rule_score\": 8, \"flags\": []}"
    },
    {
     "role": "assistant",
     "content": "{\"tool\": \"score_job\", \"arguments\": {\"source\": \"lever\", \"job_id\": \"9c1f7a52-3b7e-4c1d-9a0e-2f6b8d5c4a11\"}}"
    },
    {
     "role": "tool",
     "name": "score_job",
     "content": "{\"title\": \"SDET - Test Automation (Remote)\", \"fit_score\": 84, \"rule_score\": 8, \"flags\": []}"
    },
    {
     "role": "assistant",
     "content": "{\"tool\": \"export_shortlist\", \"arguments\": {}}"
    },
    {
     "role": "tool",
     "name": "export_shortlist",
     "content": "{\"rows\": 2, \"csv\": \"output/shortlist.csv\", \"digest\": \"output/today.md\"}"
    },
    {
     "role": "assistant",
     "content": "Scored the top 2 roles and wrote the shortlist. Read output/today.md, then apply yourself."
    }
   ],
   "explain": [
    "A reply with 'final' and no tool ends the loop: run_agent() returns the messages and the step count.",
    "Nothing was submitted. The agent's last act is writing two files for a human."
   ]
  }
 ]
};
