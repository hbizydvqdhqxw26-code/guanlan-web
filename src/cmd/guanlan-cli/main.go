// Command guanlan-cli queries an existing Web instance. It never runs a feed.
package main

import (
	"guanlanweb/internal/cli"
	"os"
)

func main() {
	os.Exit(cli.Run(os.Args[1:], cli.DefaultAddress, false, os.Stdout, os.Stderr))
}
