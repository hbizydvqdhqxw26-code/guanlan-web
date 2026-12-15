package main

import (
	"testing"
	"time"
)

func TestIndexTailErrorTracksRemainingGap(t *testing.T) {
	for _, complete := range []bool{true, false} {
		t.Run(map[bool]string{true: "repaired", false: "missing"}[complete], func(t *testing.T) {
			src, _ := minuteFixture(t)
			at, _ := time.ParseInLocation(time.DateTime, iso(assetDay)+" 15:12:00", sh)
			now = func() time.Time { return at }
			const code = "000001.SH"
			src.respond = func(n string, _ params) (table, error) {
				var v table
				if n == "rt_idx_min_daily" {
					for _, tm := range sessionKeys(1, "15:00") {
						if !complete && tm == "15:00" {
							continue
						}
						v.Items = append(v.Items, []any{code, "1MIN", iso(assetDay) + " " + tm + ":00", 3000., 3000., 3000., 3000., 1., 3000.})
					}
				}
				return v, nil
			}
			for i := 0; i < 2; i++ {
				v, err := minuteIndex(code, assetDay, "15:00", true)
				if (err == nil) != complete || (v["15:00"] != nil) != complete || v["14:59"] == nil {
					t.Fatal(i, err, len(v))
				}
			}
		})
	}
}
