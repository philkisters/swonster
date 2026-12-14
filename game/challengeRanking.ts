export interface RankedChallengeScore {
  id: string
  highScore: number | null
  bestAt: number | null
}

export function challengeCompletionTime(value: unknown): number | null {
  if (value == null) return null
  if (typeof value !== 'object' || !('seconds' in value) || !('nanoseconds' in value)
    || typeof value.seconds !== 'number' || !Number.isSafeInteger(value.seconds)
    || typeof value.nanoseconds !== 'number' || !Number.isInteger(value.nanoseconds)
    || value.nanoseconds < 0 || value.nanoseconds >= 1_000_000_000) {
    throw new Error('Invalid challenge completion time.')
  }
  return value.seconds * 1000 + value.nanoseconds / 1_000_000
}

export function rankChallengeScores<T extends RankedChallengeScore>(participants: readonly T[]): T[] {
  const groups = new Map<number | null, T[]>()
  for (const participant of participants) {
    const group = groups.get(participant.highScore) ?? []
    group.push(participant)
    groups.set(participant.highScore, group)
  }
  return [...groups.entries()]
    .sort(([a], [b]) => a === null ? (b === null ? 0 : 1) : b === null ? -1 : b - a)
    .flatMap(([, group]) => {
      const allHaveTimes = group.every(player => player.bestAt !== null)
      return group.sort((a, b) =>
        (allHaveTimes ? a.bestAt! - b.bestAt! : 0) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    })
}
