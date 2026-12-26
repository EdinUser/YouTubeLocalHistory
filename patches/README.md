# Development dependency compatibility

The patched `domutils` 4 release removes `isTag`, but the versions of
`css-select` and `cheerio-select` required by `web-ext`'s linter still expect it
on their DOM adapter. These patches provide that function from `domhandler` in
both CommonJS and ES module builds. They are applied by `patch-package` during
installation.

Remove the patches and revisit the `domutils` and `css-what` overrides when the
upstream linter stack supports the patched major versions directly. The Jest
configuration also transforms the patched ES-module `parse5` and its `entities`
dependency for CommonJS test suites.
