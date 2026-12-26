/** false: the browser refused, nothing was copied */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // the Clipboard API needs a secure context; plain http on the local network falls back to the old way
    const area = document.createElement('textarea');
    area.value = text;
    // an open dialog makes everything outside of it unreachable, also for selecting
    ([...document.querySelectorAll('dialog[open]')].at(-1) ?? document.body).appendChild(area);
    area.select();
    const copied = document.execCommand('copy');
    area.remove();
    return copied;
  }
}
