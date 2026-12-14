import { describe, expect, it } from 'vitest'
import { challengeCompletionTime, rankChallengeScores } from '../game/challengeRanking'

describe('challenge ranking', () => {
  it('ranks higher scores first and breaks ties by earliest completed best score', () => {
    const players = [
      { id: 'later', highScore: 50, bestAt: 20 },
      { id: 'unscored', highScore: null, bestAt: null },
      { id: 'earlier', highScore: 50, bestAt: 10 },
      { id: 'best', highScore: 60, bestAt: 30 },
    ]
    expect(rankChallengeScores(players).map(player => player.id)).toEqual(['best', 'earlier', 'later', 'unscored'])
  })

  it('uses player IDs for a whole tied group if any legacy completion time is missing', () => {
    const players = [
      { id: 'c', highScore: 50, bestAt: 1 },
      { id: 'b', highScore: 50, bestAt: null },
      { id: 'a', highScore: 50, bestAt: 9 },
    ]
    expect(rankChallengeScores(players).map(player => player.id)).toEqual(['a', 'b', 'c'])
  })

  it('retains sub-millisecond Firestore timestamp precision', () => {
    const earlier = challengeCompletionTime({ seconds: 1, nanoseconds: 123_456_000 })
    const later = challengeCompletionTime({ seconds: 1, nanoseconds: 123_457_000 })
    expect(earlier).not.toBeNull()
    expect(later).not.toBeNull()
    expect(later!).toBeGreaterThan(earlier!)
  })
})
