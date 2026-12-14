package screener

import (
	"crypto/sha256"
	"encoding/binary"
	"math"
	"slices"
	"sync"
	"sync/atomic"
)

// Cache pure kernels only, after suspension removal and gap insertion. The
// complete numeric input includes the warmup, adjustment and any revisions.
// Equal tails with different prefixes must never share recursive state.
type lineSet [3][]float64
type lineKey struct {
	name   string
	args   [3]int
	digest [32]byte
}

var lineCache = struct {
	sync.Mutex
	next    int
	keys    [256]lineKey
	entries map[lineKey]func() lineSet
	builds  atomic.Int64
}{entries: make(map[lineKey]func() lineSet)}

var MACDHistorySteps, MACDHeadSteps atomic.Int64

func LineBuilds() int64 { return lineCache.builds.Load() }

func sharedLine(name string, args [3]int, index int, compute func() lineSet, inputs ...[]float64) []float64 {
	build := func() lineSet { lineCache.builds.Add(1); return compute() }
	if len(inputs[0]) > 8192 {
		return build()[index]
	}
	buf := make([]byte, 0, len(inputs)*(len(inputs[0])+1)*8)
	for _, vs := range inputs {
		buf = binary.LittleEndian.AppendUint64(buf, uint64(len(vs)))
		for _, v := range vs {
			buf = binary.LittleEndian.AppendUint64(buf, math.Float64bits(v))
		}
	}
	key := lineKey{name, args, sha256.Sum256(buf)}
	lineCache.Lock()
	get := lineCache.entries[key]
	if get == nil {
		get = sync.OnceValue(build)
		delete(lineCache.entries, lineCache.keys[lineCache.next])
		lineCache.keys[lineCache.next] = key
		lineCache.next = (lineCache.next + 1) % len(lineCache.keys)
		lineCache.entries[key] = get
	}
	lineCache.Unlock()
	return slices.Clone(get()[index])
}
