# api.rushstack.io

This project builds the API section of the `rushstack.io` website.

The API section is hosted as a separate Docusaurus deployment:

- URL: https://api.rushstack.io/
- GitHub Pages: https://github.com/microsoft/api.rushstack.io-website/

## Updating API docs

To update the API docs using latest APIs extracted from the Rush Stack repo, first navigate
to your local clone of the https://github.com/microsoft/rushstack repo:

```
rush install
rush build
```

Collect the generated API models from the Rush Stack checkout:

```bash
node repo-scripts/repo-toolbox/lib-commonjs/start.js collect-project-files \
  --subfolder temp/api --output-path /absolute/path/to/collected-api
```

Then, in this project's folder:

```bash
rush install
rush build --to-except api.rushstack.io
rushx update-api-docs --api-json-folder /absolute/path/to/collected-api
rushx build
```

The same input-folder command accepts an extracted `api` artifact from the publishing pipeline.
Generation uses the installed, pinned API Documenter and stages its output before replacing
`docs/pages` and `data/api_nav.json`. Empty input, missing packages, generation errors, and invalid
navigation leave the existing documentation unchanged.

Generated pages use Docusaurus's CommonMark format so TypeScript braces are not interpreted as
JavaScript expressions. Keep the generated front matter and do not convert HTML comments to JSX.
The existing checked-in pages are rendered with legacy separator compatibility until the automated
update regenerates them; the compatibility path does not rewrite files on disk.

Check in the resulting `docs/pages` and `data/api_nav.json` changes and include them in your PR.
