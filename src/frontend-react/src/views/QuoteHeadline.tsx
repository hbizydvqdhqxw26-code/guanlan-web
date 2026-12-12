import {dir, fmtPct, fmtPrice} from '../lib/format'

interface QuoteHeadlineProps {
  price: number | null
  changePct: number | null
  digits?: number
  density?: 'regular' | 'compact'
}

/** 图表主读数。价格和涨跌各占一个固定位置，调用方提供当前点。 */
export function QuoteHeadline({price, changePct, digits = 2, density = 'regular'}: QuoteHeadlineProps) {
  const priceText = fmtPrice(price, digits)
  const changeText = fmtPct(changePct)
  return (
    <div className="quote-headline num" data-density={density} data-precision={digits > 2 ? 'extended' : undefined}>
      <span className="quote-headline-price" title={priceText}>{priceText}</span>
      <span className="quote-headline-change" data-direction={dir(changePct)} title={changeText}>{changeText}</span>
    </div>
  )
}
