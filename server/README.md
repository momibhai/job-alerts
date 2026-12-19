# Job watcher, server half
Built from the laptop's job_watcher.js: `node build.js <path of job_watcher.js>` (takes out the phone number and the ntfy topic). The server takes `server/job_watcher.js` from this repository every 5 minutes, checks its syntax and restarts itself.

- Runs as its own user `jobwatch` in /opt/job-watcher, limited to 2 GB RAM and 60% of one core. No domain, open port, nginx change or database.
- WATCH_PART=public: forums, job boards, LinkedIn Jobs. No LinkedIn or Facebook login on the server.
- WhatsApp: `node job_watcher.js qr` draws the QR in the terminal.
- Never put logins, cookies, phone numbers or the ntfy topic in this repository.
