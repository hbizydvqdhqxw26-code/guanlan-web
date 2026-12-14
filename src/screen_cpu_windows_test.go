package main

import "syscall"

func init() {
	processSeconds = func() float64 {
		var start, end, k, u syscall.Filetime
		p, _ := syscall.GetCurrentProcess()
		if syscall.GetProcessTimes(p, &start, &end, &k, &u) != nil {
			return 0
		}
		return (float64(uint64(k.HighDateTime)<<32|uint64(k.LowDateTime)) + float64(uint64(u.HighDateTime)<<32|uint64(u.LowDateTime))) / 1e7
	}
}
