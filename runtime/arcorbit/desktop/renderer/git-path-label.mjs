// Preserve the filename first, then directories from the repository root down.
export function fitGitPath(path, availableWidth, measure) {
  if (measure(path) <= availableWidth) return path;
  const parts = path.split('/');
  const filename = parts.pop();
  for (let kept = parts.length - 1; kept >= 0; kept--) {
    const candidate = [...parts.slice(0, kept), '…', filename].join('/');
    if (measure(candidate) <= availableWidth) return candidate;
  }
  // The caller clips only when even the filename itself cannot fit.
  return filename;
}

export function sortGitPaths(files) {
  return [...files].sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
}
