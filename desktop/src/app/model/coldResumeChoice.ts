export type ColdResumeChoice = "resume" | "compact" | "cancel";

type Send = () => boolean | Promise<boolean>;
type CompactThenSend = (send: () => void) => void;

export function runColdResumeChoice(input: {
  choice: ColdResumeChoice;
  send: Send;
  compactThenSend: CompactThenSend;
  onAccepted: () => void;
}): void {
  if (input.choice === "cancel") {
    return;
  }
  const submit = () => {
    const result = input.send();
    if (typeof result === "boolean") {
      if (result) {
        input.onAccepted();
      }
      return;
    }
    void result.then((accepted) => {
      if (accepted) {
        input.onAccepted();
      }
    });
  };
  if (input.choice === "resume") {
    submit();
  } else {
    input.compactThenSend(submit);
  }
}
