// Authentication doubles are installed only by individual test suites.
// Never inject credentials or an alternate authentication provider here.

// Tests keep the original per-request access lookup unless a suite (or the command line) asks for
// the one-round-trip snapshot. Unset, the app would check the database catalogue on its own.
process.env.CONSOLIDATED_CONTEXT_READS ??= '0';
