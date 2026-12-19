import { execSync } from "node:child_process";

if (process.env.CI) {
	process.exit(0);
}

try {
	execSync("git config core.hooksPath .githooks", { stdio: "ignore" });
} catch {
	// Ignore if not inside a git worktree (e.g. tarball install)
}
