import process from "node:process";

const allowedReleaseNoteSubsections = new Set([
  "Added",
  "Fixed",
  "Improved",
  "Changed",
  "Documentation",
  "Internal Changes"
]);

export function validatePrBody(body: string, labels: readonly string[] = []): string[] {
  const failures: string[] = [];
  const hasSkipChangelog = labels.some((label) => label.toLowerCase() === "skip-changelog");

  if (!/^##\s+Summary\s*$/im.test(body)) {
    failures.push('PR body must include a "## Summary" section.');
  }

  if (!/^##\s+Checks\s*$/im.test(body)) {
    failures.push('PR body must include a "## Checks" section.');
  }

  const releaseNotesMatch = /^##\s+Release Notes\s*$/im.exec(body);
  if (!releaseNotesMatch && !hasSkipChangelog) {
    failures.push('PR body must include a "## Release Notes" section or carry the "skip-changelog" label.');
  }

  if (releaseNotesMatch) {
    const afterHeading = body.slice(releaseNotesMatch.index + releaseNotesMatch[0].length);
    const nextSection = /^##\s+/m.exec(afterHeading);
    const sectionBody = (nextSection ? afterHeading.slice(0, nextSection.index) : afterHeading)
      .replace(/<!--[\s\S]*?-->/g, "")
      .trim();

    if (!hasSkipChangelog) {
      const meaningfulLines = sectionBody
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter((line) => line.length > 0 && line !== "-");

      if (meaningfulLines.length === 0) {
        failures.push('PR "## Release Notes" section must not be empty unless the "skip-changelog" label is applied.');
      }
    }

    for (const match of sectionBody.matchAll(/^###\s+(.+?)\s*$/gm)) {
      const title = match[1]?.trim() ?? "";
      if (!allowedReleaseNoteSubsections.has(title)) {
        failures.push(
          `Unsupported "## Release Notes" subsection "### ${title}". Allowed: ${[...allowedReleaseNoteSubsections].join(", ")}.`
        );
      }
    }
  }

  return failures;
}

if (process.env.VERIFY_PR_BODY_CLI === "1") {
  const body = process.env.PR_BODY ?? "";
  const labels = (process.env.PR_LABELS ?? "")
    .split(",")
    .map((label) => label.trim())
    .filter(Boolean);
  const failures = validatePrBody(body, labels);

  if (failures.length > 0) {
    console.error(`PR body check failed:\n- ${failures.join("\n- ")}`);
    process.exit(1);
  }

  console.log("PR body matches VoxType release-notes template.");
}
