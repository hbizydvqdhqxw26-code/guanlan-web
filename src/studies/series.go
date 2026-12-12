package screener

import (
	"math"
	"sync"
)

func (s *Series) SetCustomIndicators(specs []CustomIndicatorSpec) error {
	registry, err := compileCustomRegistry(specs)
	if err != nil {
		return err
	}
	s.setCustomRegistry(&registry)
	return nil
}

type customSeriesCache struct {
	registry *customRegistry
	results  sync.Map // *CompiledCustomIndicator -> *customIndicatorCacheEntry
}

func (s *Series) setCustomRegistry(registry *customRegistry) {
	s.custom.Store(&customSeriesCache{registry: registry})
}

func (s *Series) inheritCustomIndicators(base *Series) {
	if base != nil {
		if cache := base.custom.Load(); cache != nil {
			s.setCustomRegistry(cache.registry)
		}
	}
}

func (s *Series) evalCustomReference(name string, bound *CompiledCustomIndicator) []float64 {
	n := s.Len()
	cache := s.custom.Load()
	if cache == nil && bound == nil {
		return nanSlice(n)
	}
	id, key, ok := splitCustomReference(name)
	compiled := bound
	if cache != nil {
		compiled = (*cache.registry)[id]
	}
	if !ok || compiled == nil {
		return nanSlice(n)
	}
	output, ok := compiled.outputByKey[key]
	if !ok || output.kind == "none" {
		return nanSlice(n)
	}
	base, start := s.historySpan()
	end := start + n
	results := &s.customBound
	if cache != nil {
		results = &cache.results
	}
	if end == base.Len() {
		shared := base.custom.Load()
		switch {
		case cache != nil && shared != nil && shared.registry == cache.registry:
			results = &shared.results
		case cache == nil:
			results = &base.customBound
		}
	}
	raw, found := results.Load(compiled)
	if !found {
		raw, _ = results.LoadOrStore(compiled, &customIndicatorCacheEntry{})
	}
	entry := raw.(*customIndicatorCacheEntry)
	entry.once.Do(func() {
		view := compiled.evaluationView(base, end)
		entry.values = make([][]float64, len(compiled.steps))
		for _, out := range compiled.outputs {
			entry.values[out.slot] = view.customLocals[out.slot]
		}
	})
	return entry.values[output.slot][start:end]
}

func ptrNonNegOrNaN(p *float64) float64 {
	if p == nil || *p < 0 || math.IsNaN(*p) || math.IsInf(*p, 0) {
		return math.NaN()
	}
	return *p
}
