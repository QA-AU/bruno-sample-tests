# Bruno sample tests

Sample Bruno collections for practising API tests against the public httpbin.org service. Nothing here needs a real credential.

## What is included

| Collection | Requests | What it checks |
|---|---|---|
| Auth - Basic | 2 | Valid basic-auth login returns 200; wrong password returns 401 |
| Auth - Bearer Token | 2 | Bearer token is accepted; missing token is rejected with 401 |
| JSON POST - Validation | 1 | POST with a JSON body is echoed back and validated |

Requests use scripts before and after the request (`script:pre-request` and `script:post-response`), and `test()` checks written with `expect`. Some collections also set a collection-level pre-request script.

## Setup

1. Install Node.js 20 or later.
2. Run `npm install` in this folder. This installs the Bruno CLI 4.3.0.

## Run the tests

```bash
npm test
```

The runner prints one PASS or FAIL line per collection and a total. Exit code 0 means everything passed.

To write JUnit and JSON reports:

```bash
npm run test:junit
```

## Environment and secrets

The environment is `Demo (httpbin)`, with `baseUrl` and `username` in the file. `password` and `token` are declared as secrets, so their values are not stored here.

- The defaults (`password`, `demo-token-123456`) are public test values for httpbin.org.
- To use your own values, set `BRU_PASSWORD` and `BRU_TOKEN` before running `npm test`.
- Do not commit real values. Keep them in your shell or CI secrets.

## Running a single collection

```bash
cd "Auth - Basic"
npx bru run -r --env "Demo (httpbin)" --env-var password=password
```

Bruno's CLI must run from inside the collection folder. The runner in `tools/bruno-run.js` takes care of this for you.
