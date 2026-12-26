import type { Asset } from '@shared/types'

export interface FontStyleEntry {
  asset: Asset
  styleLabel: string
  weightRank: number
  isItalic: boolean
}

export interface FontFamilyGroup {
  key: string
  displayName: string
  styles: FontStyleEntry[]
  representativeAsset: Asset
}

const WEIGHT_RULES: Array<{ re: RegExp; label: string; rank: number }> = [
  { re: /^(?:extra\s*black|ultra\s*black|heavy\s*black|特黑|超黑)$/i, label: 'ExtraBlack', rank: 950 },
  { re: /^(?:black|heavy|重黑|黑体)$/i, label: 'Black', rank: 900 },
  { re: /^(?:extra\s*bold|ultra\s*bold|特粗|超粗)$/i, label: 'ExtraBold', rank: 800 },
  { re: /^(?:semi\s*bold|demi\s*bold|semi|demi|中粗|半粗)$/i, label: 'SemiBold', rank: 600 },
  { re: /^(?:bold|粗体|粗)$/i, label: 'Bold', rank: 700 },
  { re: /^(?:medium|med|中等|中黑|中)$/i, label: 'Medium', rank: 500 },
  { re: /^(?:extra\s*light|ultra\s*light|纤细|超细)$/i, label: 'ExtraLight', rank: 200 },
  { re: /^(?:thin|hairline|极细)$/i, label: 'Thin', rank: 100 },
  { re: /^(?:light|细体|细)$/i, label: 'Light', rank: 300 },
  { re: /^(?:regular|normal|book|roman|text|std|常规|标准|正体)$/i, label: 'Regular', rank: 400 },
  { re: /^w([1-9])$/i, label: 'Regular', rank: 400 },
  { re: /^(100|200|300|400|500|600|700|800|900)$/, label: 'Regular', rank: 400 }
]

const W_RANK_MAP: Record<number, { label: string; rank: number }> = {
  1: { label: 'W1 Thin', rank: 100 },
  2: { label: 'W2 ExtraLight', rank: 200 },
  3: { label: 'W3 Light', rank: 300 },
  4: { label: 'W4 Regular', rank: 400 },
  5: { label: 'W5 Medium', rank: 500 },
  6: { label: 'W6 SemiBold', rank: 600 },
  7: { label: 'W7 Bold', rank: 700 },
  8: { label: 'W8 ExtraBold', rank: 800 },
  9: { label: 'W9 Heavy', rank: 900 }
}

const SINGLE_SUFFIX_TOKEN_RE =
  /^(?:extra\s*black|ultra\s*black|extra\s*bold|ultra\s*bold|semi\s*bold|demi\s*bold|extra\s*light|ultra\s*light|hairline|thin|light|regular|normal|book|roman|medium|med|semi|demi|bold|heavy|black|italic|oblique|it|condensed|cond|narrow|extended|ext|variable|vf|w[1-9]|100|200|300|400|500|600|700|800|900|极细|纤细|细体|细|常规|标准|中等|中黑|中粗|半粗|粗体|特粗|超粗|重黑|特黑|超黑|斜体)$/i

const TRAILING_COMBINED_STYLE_RE =
  /[\s_-]*(ExtraBlack|UltraBlack|ExtraBold|UltraBold|SemiBold|DemiBold|ExtraLight|UltraLight|Hairline|Thin|Light|Regular|Normal|Book|Roman|Medium|Bold|Heavy|Black|Italic|Oblique|Condensed|Variable|VF|W[1-9]|极细|纤细|细体|常规|标准|中等|中黑|中粗|半粗|粗体|特粗|超粗|重黑|特黑|超黑|斜体)$/i

const ITALIC_RE = /(?:italic|oblique|\bit\b|斜体)/i

function parseStyleWeight(rawStyle: string): { label: string; rank: number; isItalic: boolean } {
  const cleaned = rawStyle.replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim()
  if (!cleaned) return { label: 'Regular', rank: 400, isItalic: false }

  const isItalic = ITALIC_RE.test(cleaned)
  const withoutItalic = cleaned
    .replace(/(?:italic|oblique|斜体)/gi, '')
    .replace(/\bit\b/gi, '')
    .replace(/\s+/g, ' ')
    .trim()

  if (!withoutItalic) {
    return { label: 'Italic', rank: 400, isItalic: true }
  }

  const wMatch = /^w([1-9])$/i.exec(withoutItalic)
  if (wMatch) {
    const entry = W_RANK_MAP[Number(wMatch[1])]
    return {
      label: isItalic ? `${entry.label} Italic` : entry.label,
      rank: entry.rank,
      isItalic
    }
  }

  const numMatch = /^(100|200|300|400|500|600|700|800|900)$/.exec(withoutItalic)
  if (numMatch) {
    const n = Number(numMatch[1])
    return {
      label: isItalic ? `${n} Italic` : String(n),
      rank: n,
      isItalic
    }
  }

  for (const rule of WEIGHT_RULES) {
    if (rule.re.test(withoutItalic)) {
      return {
        label: isItalic ? `${rule.label} Italic` : rule.label,
        rank: rule.rank,
        isItalic
      }
    }
  }

  // Compound style like "Bold Condensed" or "SemiBold Narrow"
  let detectedRank = 400
  if (/extra\s*black|ultra\s*black/i.test(withoutItalic)) detectedRank = 950
  else if (/black|heavy|重黑/i.test(withoutItalic)) detectedRank = 900
  else if (/extra\s*bold|ultra\s*bold|特粗/i.test(withoutItalic)) detectedRank = 800
  else if (/semi\s*bold|demi\s*bold|中粗|半粗/i.test(withoutItalic)) detectedRank = 600
  else if (/bold|粗体/i.test(withoutItalic)) detectedRank = 700
  else if (/medium|中黑|中等/i.test(withoutItalic)) detectedRank = 500
  else if (/extra\s*light|ultra\s*light|纤细/i.test(withoutItalic)) detectedRank = 200
  else if (/thin|hairline|极细/i.test(withoutItalic)) detectedRank = 100
  else if (/light|细体/i.test(withoutItalic)) detectedRank = 300

  return { label: cleaned, rank: detectedRank, isItalic }
}

function parseFromFileName(fileName: string): { familyName: string; rawStyle: string } {
  const base = fileName.replace(/\.[^.]+$/, '').trim()
  if (!base) return { familyName: fileName, rawStyle: 'Regular' }

  // Strip trailing bracketed metadata like "[1]" or "(1)" for duplicate copies
  const cleanBase = base.replace(/\s*\(\d+\)\s*$/, '').trim()

  // First try splitting on explicit delimiters (-, _, space) from the tail
  const delimitedParts = cleanBase.split(/[-_\s]+/).filter(Boolean)
  if (delimitedParts.length >= 2) {
    const styleTokens: string[] = []
    while (delimitedParts.length > 1) {
      const last = delimitedParts[delimitedParts.length - 1]
      if (SINGLE_SUFFIX_TOKEN_RE.test(last)) {
        styleTokens.unshift(delimitedParts.pop()!)
      } else {
        break
      }
    }
    if (styleTokens.length > 0) {
      const familyName = delimitedParts.join(' ').trim()
      if (familyName) {
        return { familyName, rawStyle: styleTokens.join(' ') }
      }
    }
  }

  // Fallback: peel trailing CamelCase/CJK style tokens (e.g. "NotoSansSCBoldItalic")
  let fam = cleanBase
  const peeled: string[] = []
  for (let iter = 0; iter < 3; iter++) {
    const m = TRAILING_COMBINED_STYLE_RE.exec(fam)
    if (!m || m.index <= 1) break
    peeled.unshift(m[1])
    fam = fam.slice(0, m.index).replace(/[\s_-]+$/, '').trim()
  }
  if (peeled.length > 0 && fam.length >= 2) {
    return { familyName: fam, rawStyle: peeled.join(' ') }
  }

  return { familyName: cleanBase, rawStyle: 'Regular' }
}

function normalizeFamilyKey(name: string): string {
  return name
    .toLowerCase()
    .replace(/[\s_-]+/g, '')
    .trim()
}

const NAME_COLLATOR = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })

export function groupFontAssetsIntoFamilies(assets: Asset[]): FontFamilyGroup[] {
  const map = new Map<string, { displayName: string; styles: FontStyleEntry[] }>()

  for (const asset of assets) {
    const metaFam = asset.extraMeta?.fontFamilyName?.trim()
    const metaSub = asset.extraMeta?.fontSubfamilyName?.trim()

    let familyName: string
    let rawStyle: string
    if (metaFam) {
      familyName = metaFam
      rawStyle = metaSub || parseFromFileName(asset.fileName).rawStyle
    } else {
      const parsed = parseFromFileName(asset.fileName)
      familyName = parsed.familyName
      rawStyle = parsed.rawStyle
    }

    const key = normalizeFamilyKey(familyName) || String(asset.id)
    const { label, rank, isItalic } = parseStyleWeight(rawStyle)

    let group = map.get(key)
    if (!group) {
      group = { displayName: familyName, styles: [] }
      map.set(key, group)
    } else if (metaFam && group.displayName !== metaFam && group.displayName.length > metaFam.length) {
      // Prefer cleaner OpenType metadata family name if available
      group.displayName = metaFam
    }

    group.styles.push({
      asset,
      styleLabel: label,
      weightRank: rank,
      isItalic
    })
  }

  const families: FontFamilyGroup[] = []
  for (const [key, g] of map.entries()) {
    g.styles.sort((a, b) => {
      if (a.weightRank !== b.weightRank) return a.weightRank - b.weightRank
      if (a.isItalic !== b.isItalic) return a.isItalic ? 1 : -1
      return NAME_COLLATOR.compare(a.asset.fileName, b.asset.fileName)
    })

    // Pick representative style closest to Regular (400) upright
    let rep = g.styles[0]
    let bestDist = Infinity
    for (const st of g.styles) {
      const dist = Math.abs(st.weightRank - 400) + (st.isItalic ? 50 : 0)
      if (dist < bestDist) {
        bestDist = dist
        rep = st
      }
    }

    families.push({
      key,
      displayName: g.displayName,
      styles: g.styles,
      representativeAsset: rep.asset
    })
  }

  families.sort((a, b) => NAME_COLLATOR.compare(a.displayName, b.displayName))
  return families
}

export function pickBestMatchingStyle(
  family: FontFamilyGroup,
  preferredWeightRank: number,
  preferredItalic: boolean
): FontStyleEntry {
  let best = family.styles[0]
  let bestDist = Infinity
  for (const st of family.styles) {
    const dist = Math.abs(st.weightRank - preferredWeightRank) + (st.isItalic === preferredItalic ? 0 : 40)
    if (dist < bestDist) {
      bestDist = dist
      best = st
    }
  }
  return best
}
