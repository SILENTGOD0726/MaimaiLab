import { describe, expect, it } from 'vitest'
import { divingFishStatusLabel, formatDivingFishSyncMessage } from './divingfishReport'

describe('divingfish report summary', () => {
  it('summarizes counts and waterfish reported rating without leaking anything', () => {
    const msg = formatDivingFishSyncMessage({
      new: 12, unchanged: 40, unresolved: 3, rebound: 5, utageExcluded: 2,
      errors: [{ row: 2, message: 'x' }], runId: 'r1',
      waterfish: { reportedRating: 14250, nickname: 'player' }
    })
    expect(msg).toContain('新增 12')
    expect(msg).toContain('重复跳过 40')
    expect(msg).toContain('未匹配 3')
    expect(msg).toContain('宴会场排除 2')
    expect(msg).toContain('自动回填谱面 5')
    expect(msg).toContain('1 行字段异常未入库')
    expect(msg).toContain('水鱼报告总分 14250')
    expect(msg).not.toContain('player')
  })

  it('labels oauth status states accurately', () => {
    expect(divingFishStatusLabel(null)).toBe('读取状态中…')
    expect(divingFishStatusLabel({ connected: false, accessTokenValid: false })).toBe('未连接')
    expect(divingFishStatusLabel({ connected: true, accessTokenValid: true })).toBe('已连接（令牌有效）')
    expect(divingFishStatusLabel({ connected: true, accessTokenValid: false })).toContain('自动刷新')
  })
})