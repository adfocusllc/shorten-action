# AdFoc.us short links for your releases

A GitHub Action that makes an AdFoc.us short link for each file of a release: your mod's jar, your map's zip, your
pack. It can add the links to the release notes, and hands them to the next steps of your job.

## Set up

1. Make a key under **Tools** in your AdFoc.us Dashboard. Pick **Create links only**: it can make links and read
   nothing else.
2. In your repository: **Settings**, **Secrets and variables**, **Actions**, **New repository secret**. Name it
   `ADFOCUS_API_KEY` and paste the key.
3. Add `.github/workflows/adfocus.yml`:

```yaml
name: AdFoc.us links
on:
  release:
    types: [published]

jobs:
  links:
    runs-on: ubuntu-latest
    permissions:
      contents: write # only for add-to-release-notes
    steps:
      - uses: adfocusllc/shorten-action@v1
        with:
          api-key: ${{ secrets.ADFOCUS_API_KEY }}
          files: |
            *.jar
            !*-sources.jar
          add-to-release-notes: true
```

Publish a release with your files on it and the notes end with:

```markdown
**Downloads**

- [your-mod-1.4.0.jar](https://adfoc.us/x1234567)
```

Running it again (or editing the release) never makes a second link: the same address always gives back the same
link, and the block in the notes is replaced, not added twice. Visitors see the AdFoc.us page and its wait before your
file, as with every AdFoc.us link.

If your build uploads the files in the same workflow, put this step after the upload.

## Inputs

| Input | Default | What it does |
|---|---|---|
| `api-key` | (required) | Your AdFoc.us key, from a secret |
| `files` | `*` | Which release files get a link: names or patterns (`*` any run of characters, `?` one), one per line or comma separated; `!` in front leaves files out |
| `urls` | | Other addresses to make links for, one per line. Works without a release too |
| `tag` | | Read this release (by its tag) when the workflow didn't start from it |
| `add-to-release-notes` | `false` | `true` adds the links to the end of the release notes. Needs `permissions: contents: write` |
| `release-notes-heading` | `Downloads` | The heading over the links |
| `github-token` | the job's token | Reads the release and writes its notes |
| `base-url` | `https://adfoc.us` | The AdFoc.us address |

## Outputs

| Output | What it holds |
|---|---|
| `links` | JSON: a list of `{"name", "url", "short_url", "existed"}` |
| `short-urls` | The short addresses, one per line |
| `short-url` | The first short address (handy when a release has one file) |

```yaml
      - uses: adfocusllc/shorten-action@v1
        id: adfocus
        with:
          api-key: ${{ secrets.ADFOCUS_API_KEY }}
          files: "*.jar"
      - run: echo "Download: ${{ steps.adfocus.outputs.short-url }}"
```

The job's summary lists every link too.

## When it fails

- An address AdFoc.us won't accept (another ad link site, for one) is named in the log, the rest still get links, and the
  step fails at the end.
- A wrong or revoked key, a key that can only read, or AdFoc.us being unreachable stops the step at once.
- No release, no files on it, or no file matching `files` fails the step with a plain line saying which.
- A private repository's release files need a GitHub sign-in, so visitors can't download them: the step warns.

## The key and pinning

It's hidden in the log before anything is written, sent only to AdFoc.us in the `X-API-Key` header over https, and
never put in an output. The action collects nothing about you.

For security-conscious repositories, pin the full commit SHA of a release tag instead of `@v1`:

```yaml
- uses: adfocusllc/shorten-action@<full-commit-sha> # v1.0.0
```

## License

MIT, copyright AdFoc.us LLC.
