// How an incident is named on screen. A simulated incident always says so in its title, so no crop of the screen
// can make an exercise read as a real emergency.
export function incidentTitle(title: string, simulated: boolean): string {
  if (!simulated) return title;
  const bare = title.replace(/\s*\(simulated\)\s*$/i, "");
  return `Exercise: ${bare} (simulated)`;
}
