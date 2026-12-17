# Docker Deployment

The `engineering-brain` MCP server ships as a hardened, non-root container
(`node:22-bookworm-slim`, UID/GID `1000`). It speaks MCP over **stdio**, so
containers must run with `-i` (stdin open) and **never** with `-t` (a TTY
corrupts the JSON-RPC stream).

The image persists its global brain (workspace registry, shared SQLite index,
global memory) under `/data/engineering-brain` (see
`ENGINEERING_BRAIN_HOME`) and expects repositories under `/workspace`.

## Build

```bash
docker build -t engineering-brain:local .
# or
docker compose build
```

## Single-repo MCP client setup

Generate a ready-to-paste config with the CLI:

```bash
engineering-brain init --runtime docker
```

That prints (mounting the current repository):

```json
{
  "mcpServers": {
    "engineering-brain": {
      "command": "docker",
      "args": [
        "run",
        "-i",
        "--rm",
        "--cap-drop=ALL",
        "--security-opt=no-new-privileges",
        "-v",
        "/absolute/path/to/repo:/workspace",
        "-v",
        "engineering-brain-data:/data/engineering-brain",
        "ghcr.io/uranium89/engineering-brain:latest",
        "serve"
      ]
    }
  }
}
```

Paste it into your client's MCP configuration: Claude Code
(`claude mcp add-json engineering-brain '<json>'` or `.mcp.json`), Cursor
(`~/.cursor/mcp.json` / `.cursor/mcp.json`), Codex (`~/.codex/config.toml`
`[mcp_servers.engineering-brain]`), or Antigravity's MCP settings. Use an
absolute path for the repository mount.

Useful flags:

| Flag                               | Why                                                 |
| ---------------------------------- | --------------------------------------------------- |
| `-i`                               | Keeps stdin open for JSON-RPC (required).           |
| `--rm`                             | Removes the container after the client disconnects. |
| `--cap-drop=ALL`                   | Drops all Linux capabilities.                       |
| `--security-opt=no-new-privileges` | Blocks privilege escalation.                        |
| `--read-only --tmpfs /tmp`         | Optional: immutable root filesystem.                |
| `--user "$(id -u):$(id -g)"`       | Optional: match host file ownership (Linux).        |

Never mount `/var/run/docker.sock` and never use `--privileged`.

## Multi-repo System Workspaces

Mount each repository and link them into one shared index inside the
container:

```bash
docker run -i --rm \
  --cap-drop=ALL --security-opt=no-new-privileges \
  -v /path/to/repo-a:/repos/repo-a \
  -v /path/to/repo-b:/repos/repo-b \
  -v engineering-brain-data:/data/engineering-brain \
  ghcr.io/uranium89/engineering-brain:latest \
  link-repo payments /repos/repo-a /repos/repo-b
```

Then serve with the same mounts plus a workspace mount:

```bash
docker run -i --rm \
  --cap-drop=ALL --security-opt=no-new-privileges \
  -v /path/to/repo-a:/repos/repo-a \
  -v /path/to/repo-b:/repos/repo-b \
  -v engineering-brain-data:/data/engineering-brain \
  -w /repos/repo-a \
  ghcr.io/uranium89/engineering-brain:latest serve
```

`docker-compose.yml` has the same shape: uncomment the `/repos/*` mounts in
the `mcp` service and run `docker compose run --rm mcp`.

## Linux UID/GID permissions

The image runs as `node` (UID/GID `1000`). On Linux hosts where your user has
a different UID, files written into mounted repositories (for example
`.engineering-brain/sessions/`) would be owned by `1000`. Pass your own
identity:

```bash
docker run -i --rm --user "$(id -u):$(id -g)" ...
```

When using `--user`, the `/data/engineering-brain` volume must be writable by
that UID. Either use a host directory you own:

```bash
mkdir -p ~/.engineering-brain-docker
docker run ... -v "$HOME/.engineering-brain-docker:/data/engineering-brain" ...
```

or keep the default `node` user for the data volume.

## Docker Compose

```bash
docker compose run --rm mcp                 # MCP server over stdio
docker compose --profile eval run --rm eval # offline eval harness
docker compose config                      # validate the file
```

## CI

Pull requests build the image and run the hardened stdio smoke test
(`--read-only`, `--cap-drop=ALL`, non-root, `initialize` + `tools/list` +
`brain_triage`). Images are published to `ghcr.io` only for `v*` release tags.
