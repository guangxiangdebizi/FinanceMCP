# Tests

Everything here is for development. None of it is compiled into `build/` or published to npm.
User documentation lives in [`docs/`](../docs), notes for maintainers in [`docs/maintainers/`](../docs/maintainers).

| Folder | What it covers |
|---|---|
| `architecture` | Layering, import cycles, provider registration, repository layout |
| `tools` | What `tools/list` shows for each credential, profile and disabled source; input checks |
| `catalog` | `data_api_search` / `describe` / `call` and the credential-free sources |
| `server` | HTTP and stdio transports, protocol versions, credential isolation |
| `routing` | Source order, fallback, failure reasons, result status |
| `providers` | One source each: requests, units, response parsing |
| `quotes`, `factors`, `financial`, `render`, `gateway` | The `src/` folder of the same name; `financial` also has the company and fund tools |
| `eval` | Evaluation and live-check programs, with their own tests |
| `reference` | Python programs that compute the expected values independently |
| `fixtures`, `helpers` | Recorded responses and shared set-up |
| `docs` | Evaluation results and validation protocols |

```sh
npm test                                    # build, then every test, offline
npm run build && node --test test/providers/*.test.mjs   # one area
npm run eval:offline                        # catalog search and schema measurements
npm run check:sources                       # calls the credential-free interfaces, needs internet
```

A new test file goes into one of these folders as `<name>.test.mjs`. `npm test` looks exactly
one level deep, and `architecture/layout.test.mjs` fails if a test file sits anywhere else.
