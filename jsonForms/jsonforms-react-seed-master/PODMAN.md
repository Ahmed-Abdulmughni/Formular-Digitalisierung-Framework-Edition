# Podman Container Setup

## Build

Run from this project directory:

```sh
podman build -t jsonforms-jfs -f Containerfile .
```

## Run

Pass GitLab and app secrets at runtime with `.env`. The file is intentionally not copied into the image.

```sh
podman run --rm \
  --env-file .env \
  -p 5050:5050 \
  jsonforms-jfs
```

With a persistent local data directory:

```sh
podman run --rm \
  --env-file .env \
  -p 5050:5050 \
  -v ./data:/app/data:Z \
  jsonforms-jfs
```

The container starts:

```sh
node ./jfs-server.js
```

## Health Check

Open:

```text
http://localhost:5050/__health
```

## Notes

- The image builds the Vite frontend with `npm run build`.
- Runtime dependencies are installed with `npm ci --omit=dev`.
- Python runs from `/app/.venv/bin/python` to match the existing DOCX export code.
- `python-docx` is installed in that virtual environment.
- Generated DOCX and temporary export directories are created inside the container and excluded from the build context.
