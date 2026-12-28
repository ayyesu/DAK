export function proposedPlanTitle(planMarkdown: string): string | null {
  const heading = planMarkdown.match(/^\s{0,3}#{1,6}\s+(.+)$/m)?.[1]?.trim();
  return heading && heading.length > 0 ? heading : null;
}

export function stripDisplayedPlanMarkdown(planMarkdown: string): string {
  const lines = planMarkdown.trimEnd().split(/\r?\n/);
  const sourceLines = lines[0] && /^\s{0,3}#{1,6}\s+/.test(lines[0]) ? lines.slice(1) : [...lines];
  while (sourceLines[0]?.trim().length === 0) {
    sourceLines.shift();
  }
  const firstHeadingMatch = sourceLines[0]?.match(/^\s{0,3}#{1,6}\s+(.+)$/);
  if (firstHeadingMatch?.[1]?.trim().toLowerCase() === "summary") {
    sourceLines.shift();
    while (sourceLines[0]?.trim().length === 0) {
      sourceLines.shift();
    }
  }
  return sourceLines.join("\n");
}

export interface ProposedPlanSection {
  readonly heading: string;
  readonly level: number;
  readonly body: string;
}

const PLAN_HEADING_PATTERN = /^(\s{0,3})(#{1,6})\s+(.+)$/;
const FENCED_CODE_BLOCK_PATTERN = /^\s{0,3}(```|~~~)/;

function trimBlankEdgeLines(lines: string[]): string {
  let start = 0;
  let end = lines.length;
  while (start < end && (lines[start] ?? "").trim().length === 0) {
    start += 1;
  }
  while (end > start && (lines[end - 1] ?? "").trim().length === 0) {
    end -= 1;
  }
  return lines.slice(start, end).join("\n");
}

/**
 * Splits displayed plan markdown into collapsible sections at the shallowest
 * heading level present, so a card can start with every section folded and
 * let the reader open one at a time. Deeper headings stay in the section
 * body. Headings inside fenced code blocks do not start sections. Content
 * before the first section heading is returned as the preamble.
 */
export function splitPlanMarkdownIntoSections(markdown: string): {
  preamble: string;
  sections: ProposedPlanSection[];
} {
  const lines = markdown.split(/\r?\n/);
  const headings: { lineIndex: number; level: number; heading: string }[] = [];
  let inFence = false;
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] ?? "";
    if (FENCED_CODE_BLOCK_PATTERN.test(line)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) {
      continue;
    }
    const match = line.match(PLAN_HEADING_PATTERN);
    const marker = match?.[2];
    const headingText = match?.[3];
    if (marker !== undefined && headingText !== undefined) {
      headings.push({ lineIndex: index, level: marker.length, heading: headingText.trim() });
    }
  }
  if (headings.length === 0) {
    return { preamble: trimBlankEdgeLines(lines), sections: [] };
  }
  const sectionLevel = Math.min(...headings.map((heading) => heading.level));
  const sectionHeadings = headings.filter((heading) => heading.level === sectionLevel);
  const firstSectionIndex = sectionHeadings[0]?.lineIndex ?? 0;
  const preamble = trimBlankEdgeLines(lines.slice(0, firstSectionIndex));
  const sections = sectionHeadings.map((heading, sectionIndex) => {
    const nextSection = sectionHeadings[sectionIndex + 1];
    const bodyEnd = nextSection?.lineIndex ?? lines.length;
    return {
      heading: heading.heading,
      level: heading.level,
      body: trimBlankEdgeLines(lines.slice(heading.lineIndex + 1, bodyEnd)),
    };
  });
  return { preamble, sections };
}

function sanitizePlanFileSegment(input: string): string {
  const sanitized = input
    .toLowerCase()
    .replace(/[`'".,!?()[\]{}]+/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return sanitized.length > 0 ? sanitized : "plan";
}

/** Prefix of the message the app sends when the user approves a plan. */
export const PLAN_IMPLEMENTATION_PROMPT_PREFIX = "PLEASE IMPLEMENT THIS PLAN:\n";

export function buildPlanImplementationPrompt(planMarkdown: string): string {
  return `${PLAN_IMPLEMENTATION_PROMPT_PREFIX}${planMarkdown.trim()}`;
}

export function resolvePlanFollowUpSubmission(input: { draftText: string; planMarkdown: string }): {
  text: string;
  interactionMode: "default" | "plan";
} {
  const trimmedDraftText = input.draftText.trim();
  if (trimmedDraftText.length > 0) {
    return {
      text: trimmedDraftText,
      interactionMode: "plan",
    };
  }

  return {
    text: buildPlanImplementationPrompt(input.planMarkdown),
    interactionMode: "default",
  };
}

export function buildPlanImplementationThreadTitle(planMarkdown: string): string {
  const title = proposedPlanTitle(planMarkdown);
  if (!title) {
    return "Implement plan";
  }
  return `Implement ${title}`;
}

export function buildProposedPlanMarkdownFilename(planMarkdown: string): string {
  const title = proposedPlanTitle(planMarkdown);
  return `${sanitizePlanFileSegment(title ?? "plan")}.md`;
}

export function normalizePlanMarkdownForExport(planMarkdown: string): string {
  return `${planMarkdown.trimEnd()}\n`;
}

export function downloadPlanAsTextFile(filename: string, contents: string): void {
  const blob = new Blob([contents], { type: "text/markdown;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  window.setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 0);
}
