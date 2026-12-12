// JSON contracts for the Go indicator library.
export interface LegendNoteWire {
  label: string
  tone?: string
  meaning: string
}
export interface TermGlossaryWire {
  origin?: string
  summary: string
  formulaHint?: string
  legendGuide?: LegendNoteWire[]
  caveat?: string
}
export interface IndicatorGlossaryEntryWire {
  id: string
  abbr: string
  name: string
  kind: string
  category: string
  glossary: TermGlossaryWire
  subTerms?: Record<string, TermGlossaryWire>
}
export interface CustomIndicatorVarWire {
  key: string
  expression: string
}
export interface CondColorRuleWire {
  condition: string
  color: string
  legend: string
}
export interface CustomIndicatorOutputWire {
  key: string
  label: string
  expression: string
  type: string
  color?: string
  rules?: CondColorRuleWire[]
}
export interface CustomIndicatorSpecWire {
  id: string
  name: string
  abbr: string
  kind: string
  vars?: CustomIndicatorVarWire[]
  outputs: CustomIndicatorOutputWire[]
  glossary: TermGlossaryWire
  rawFormula?: string
  createdAt?: string
  updatedAt?: string
}
export interface CustomIndicatorValidationWire {
  valid: boolean
  errors?: string[]
  warnings?: string[]
  minBars: number
  references?: string[]
}
export interface CustomIndicatorSeriesResultWire {
  key: string
  label: string
  type: string
  color?: string
  values: (number | null)[]
  colors?: string[]
}
export interface EvalCustomIndicatorResultWire {
  id: string
  name: string
  abbr: string
  kind: string
  series: CustomIndicatorSeriesResultWire[]
  minBars: number
  errors?: string[]
  warnings?: string[]
}
