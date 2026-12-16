# Studio agent project generator

Use this package when changing what a newly generated agent looks like. Existing agents keep their own files. To change how all agents execute, see the [Eve runtime](../agent-runtime/README.md).

Studio imports `spec` and `scaffold` from this package. The generator returns a map of paths relative to a new agent workspace. It never writes files or registers the package.

When changing the hosted or standalone package layout, generate a sample under agents/, build it with the repository packager and run the CLI with --help. Bump the package version and use npm pack to refresh the Studio vendor archive.
