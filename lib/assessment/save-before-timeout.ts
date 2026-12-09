// When an attempt's time runs out, answers still waiting are sent before it is submitted. The wait is limited and a failed
// save never stops the submission: the database refuses answers after the end anyway.
export async function saveBeforeTimeout(flush: () => Promise<unknown>, limitMs = 5000): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      flush().catch(() => undefined),
      new Promise<void>((resolve) => { timer = setTimeout(resolve, limitMs); }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}
