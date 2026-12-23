/** What the view says while the model is rebuilt: how far it has got, or only that it is working when no count has come. */
export function rebuildNote([done, total]: [number, number]): string {
  return total > 0 ? `Rebuilding ${done} of ${total} steps` : "Rebuilding the model";
}
