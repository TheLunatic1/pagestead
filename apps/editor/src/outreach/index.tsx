import { AutomationsDialog } from "./Automations.tsx";
import { NewsletterDialog } from "./Newsletter.tsx";
import { useOutreach } from "./state.ts";

export function OutreachDialogs() {
  const open = useOutreach();
  if (open === "newsletter") return <NewsletterDialog />;
  return open === "automations" ? <AutomationsDialog /> : null;
}
