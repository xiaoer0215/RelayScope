// Offline adapters for the Chanshui question bank, judge and tokenizer posterior.
// The host supplies only the question, a bounded answer or observed input counts.
// No network, file, process, host credentials or upstream session are needed.
package main

import (
	"encoding/json"
	"math/rand"
	"unsafe"

	"relayscope.local/chanshui/internal/iq"
	"relayscope.local/chanshui/internal/tokenizer"
)

const bufferSize = 256 << 10

var input [bufferSize]byte
var output []byte
var bank *tokenizer.Bank

type query struct {
	Op           string
	Seed         int64
	Question     iq.Question
	Text         string
	Model        string
	Observations []tokenizer.Observation
	Maximum      int
	Grades       []iq.QItem
}

type tokenStep struct {
	Next       []string
	Claim      *tokenizer.ClaimCheck
	Top        tokenizer.ClassScore
	Kind       string
	Confidence float64
	Unknown    float64
}

func tokenPlan(q query) any {
	if bank == nil {
		loaded, err := tokenizer.LoadBank()
		if err != nil {
			return nil
		}
		bank = loaded
	}
	if q.Maximum < 1 || q.Maximum > 12 || len(q.Observations) > q.Maximum+2 {
		return nil
	}
	asked := make(map[string]bool)
	for _, o := range q.Observations {
		asked[o.Probe] = true
	}
	step := tokenStep{}
	if len(q.Observations) == 0 {
		step.Next = append([]string{""}, tokenizer.NextProbes(bank, nil, asked, min(3, q.Maximum))...)
		return step
	}
	post, err := tokenizer.ComputePosterior(bank, q.Observations)
	if err != nil {
		return nil
	}
	if !tokenizer.ProbingDone(post, q.Maximum) {
		step.Next = tokenizer.NextProbes(bank, post, asked, min(4, q.Maximum-post.Answered))
	} else if post.Answered >= tokenizer.DefaultMinProbes && q.Observations[len(q.Observations)-1].Probe != "" {
		step.Next = []string{""}
	}
	verdict := tokenizer.SummarizeVerdict(bank, post, q.Model)
	step.Top, step.Kind, step.Confidence = verdict.Top, verdict.Kind, verdict.Confidence
	step.Claim, step.Unknown = verdict.Claim, post.Unknown
	return step
}

func compute(q query) any {
	switch q.Op {
	case "paper":
		return iq.GenerateBattery(rand.New(rand.NewSource(q.Seed)))
	case "judge":
		points, half, tags := iq.Judge(q.Question, q.Text)
		return iq.QItem{ID: q.Question.ID, Max: q.Question.MaxScore, Earned: points, Half: half, Tags: tags}
	case "score":
		return iq.Score(q.Grades).Score
	case "tokenizer":
		return tokenPlan(q)
	}
	return nil
}

//go:wasmexport input
func inputAddr() uint32 {
	return uint32(uintptr(unsafe.Pointer(&input[0])))
}

//go:wasmexport run
func run(n uint32) uint32 {
	if n == 0 || n > bufferSize {
		return 0
	}
	defer clear(input[:n])
	var q query
	if json.Unmarshal(input[:n], &q) != nil {
		return 0
	}
	data, err := json.Marshal(compute(q))
	if err != nil || len(data) > bufferSize {
		return 0
	}
	output = data
	return uint32(len(output))
}

//go:wasmexport output
func outputAddr() uint32 {
	return uint32(uintptr(unsafe.Pointer(&output[0])))
}

func main() {}
