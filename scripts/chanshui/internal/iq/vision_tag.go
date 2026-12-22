package iq

const VisionChartV2Tag = "版式:v2-20bar-sum"

func hasTag(tags []string, target string) bool {
	for _, tg := range tags {
		if tg == target {
			return true
		}
	}
	return false
}
