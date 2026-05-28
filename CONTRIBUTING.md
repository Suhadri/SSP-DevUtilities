# Contributing

Thanks for contributing to `utility-hub`.

Current scope: this repository currently ships only `check_network_speed`.

## Development Setup

1. Clone the repo.
2. Create and activate a virtual environment.
3. Install dependencies:

```bash
python3 -m venv .venv
source .venv/bin/activate
python -m pip install -r requirements.txt
```

## Engineering Guidelines

- Keep default behavior low-overhead and safe.
- Passive mode must remain default.
- Any traffic-generating behavior must be opt-in.
- Cleanup behavior must be bounded and explicit.
- Keep cross-platform compatibility in mind (macOS/Linux/Windows).

## Pull Request Checklist

- [ ] Command behavior validated locally.
- [ ] README updated for any user-facing change.
- [ ] No secrets committed.
- [ ] Changes stay minimal and focused.

## Security

- Do not hardcode credentials, tokens, or private endpoints.
- Avoid adding dependencies without clear need.
