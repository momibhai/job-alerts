# Job alerts (cloud half)
GitHub Actions reads public pages without login (n8n, Make and Retell forums, Himalayas, Remote OK, LinkedIn Jobs) and rings the phone through ntfy for matching remote AI-automation work. The schedule asks for every 10 minutes, but GitHub often runs it only every few hours, so each run looks back 72 hours.
- Secret needed: `NTFY_TOPIC`. Never add LinkedIn, Facebook or WhatsApp logins here.
- Filters come from the laptop's `job_watcher.js`: run `node build.js path/to/job_watcher.js`, then commit.
- Job data: [Himalayas](https://himalayas.app), [Remote OK](https://remoteok.com).
