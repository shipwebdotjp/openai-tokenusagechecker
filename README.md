# openai-tokenusagechecker

A CLI tool to check OpenAI API token usage. It aggregates daily usage by project and can notify when thresholds are exceeded.  
When participating in the data sharing program, you can use up to 1M (250K) / 10M (2.5M) tokens daily depending on your Tier, and this tool allows you to quickly check if you haven't exceeded those limits.
For more detailed information about OpenAI’s data sharing program, please visit [this page](https://help.openai.com/en/articles/10306912-sharing-feedback-evaluation-and-fine-tuning-data-and-api-inputs-and-outputs-with-openai).

## Installation

Global installation (NPM package):
```
npm install -g openai-tokenusagechecker
```

Local installation (when using the package locally):
```
npm install openai-tokenusagechecker
npx openai-tokenusagechecker
# or
npx openai-tokenusagechecker --project YOUR_PROJECT_ID
```

### mise
```
mise use -g 'npm:openai-tokenusagechecker@latest'
# upgrade
mise up --minimum-release-age 0s npm:openai-tokenusagechecker
```

## Prerequisites

- Node.js >= 16
- Administrative OpenAI API key (admin key) is required. Set it in the `OPENAI_ADMIN_KEY` environment variable or specify `admin_key` in the configuration file.

## Usage

Basic execution example:
```
export OPENAI_ADMIN_KEY="YOUR_OPENAI_ADMIN_KEY"
openai-tokenusagechecker
# or
openai-tokenusagechecker --project your_project_id
```

Main options:
- `--project <project_id>`: Project ID to monitor. Optional. If omitted, fetches usage for the entire organization.
- `--config <path>`: Configuration file path (default: `./config.yml`)
- `--admin-key <key>`: Specify admin key directly (alternative to `OPENAI_ADMIN_KEY` environment variable). The key is visible to other local processes and may be captured in shell history or CI logs; prefer `OPENAI_ADMIN_KEY` or a config file with mode 0600.
- `--email <addr>`: Notification email address (overrides notify.email.to in config file)
- `--state-file <path>`: Notification deduplication state file (default: `~/.openai-tokenusagechecker/state.json`)
- `--tier <1|2|...>`: Your tier
- `--warn <percent>`: Warning threshold (default 80)
- `--alert <percent>`: Alert threshold (default 95)
- `--output-format <oneline|table|debug>`: Output format. `oneline` prints a compact single-line summary, `table` prints a human-friendly table (default), and `debug` prints the table plus additional JSON debug output to stderr. Short form: `-o`.
- `--version`: Print the version and exit. Short form: `-v`.
- `--help`: Show the usage summary. Short form: `-h`.

## Configuration file sample
`config.yml`
```
project: "YOUR_PROJECT_ID"
admin_key: "YOUR_ADMIN_KEY"
tier: 1
thresholds:
  warn: 80
  alert: 95
notify:
  email:
    to:
      - "YOUR_EMAIL_ADDRESS"
    smtp:
      host: "YOUR_SMTP_HOST"
      port: 587
      secure: false # use secure: true with port 465 for implicit TLS
      auth:
        user: "YOUR_SMTP_USER"
        pass: "YOUR_SMTP_PASSWORD"
  dedupe:
    enabled: true
    state_path: "~/.openai-tokenusagechecker/state.json" # optional
runtime:
  timezone: "UTC"
  ignore_unknown_models: true
output:
  format: "table" # oneline, table, debug
```
Example for using config file.
```
openai-tokenusagechecker --config /path/to/config.yml
```

## Notifications

Email notifications can be sent when thresholds are exceeded. SMTP settings use `notify.email.smtp` in the configuration file. With `secure: true` the connection uses implicit TLS (typically port 465); with `secure: false` the default port is 587. `notify.email.to` accepts a single address or a list of addresses.

Notifications are deduplicated per UTC day, so running the tool frequently (for example from cron) does not send the same email repeatedly:

- A `warn` notification is sent at most once per day.
- An `alert` notification (status `ALERT` or `OVER`) is sent at most once per day.
- If warn and alert are reached in the same run, one email is sent and both levels are recorded.
- If warn was already sent, a later alert still triggers one email. Once alert has been sent, no further notification is sent that day.
- The day resets at 00:00 UTC, matching the usage window.

State is stored per project (or `org` when `--project` is omitted) in `~/.openai-tokenusagechecker/state.json`. Override the location with `notify.dedupe.state_path` or `--state-file`, or disable the behavior with `notify.dedupe.enabled: false`.

Because the state file is local, multiple hosts or ephemeral containers need a shared or persistent volume to avoid duplicate notifications.

# Display Examples
## oneline
```
group-1M: 85.1K(34.0%)[OK],group-10M: 674.5K(27.0%)[OK]
```

## table
```
┌───────────┬────────┬────────┬────────┬──────┬────────┬────────┐
│ Group     │  Input │ Output │  Total │  Cap │ Usage% │ Status │
├───────────┼────────┼────────┼────────┼──────┼────────┼────────┤
│ group-1M  │  45.9K │  39.2K │  85.1K │ 250K │  34.0% │ OK     │
├───────────┼────────┼────────┼────────┼──────┼────────┼────────┤
│ group-10M │ 647.3K │  27.2K │ 674.5K │ 2.5M │  27.0% │ OK     │
└───────────┴────────┴────────┴────────┴──────┴────────┴────────┘
```

## debug
When run with `--output-format debug` the tool prints the same table output and also emits a JSON dump of `rows` to stderr for troubleshooting:
```
DEBUG rows: [{ "group": "group-1M", "total": 85100, "usagePct": "34.0%", "status": "OK", ... }, ...]
```

## Development

Repository: https://github.com/shipwebdotjp/openai-tokenusagechecker

Testing:
```
npm test
```

Build:
- This package distributes source code as-is. No build process required (uses Node.js ESM).

## License

MIT
