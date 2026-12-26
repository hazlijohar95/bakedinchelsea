// @ts-check

/** Saves something made in the page as a file. @param {Blob} blob @param {string} name */
export function save(blob, name) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  // Safari starts the download a moment after the click, and an address revoked too soon downloads nothing.
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
