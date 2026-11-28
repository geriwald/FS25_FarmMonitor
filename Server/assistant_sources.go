package main

// Module endpoints the assistant may read on integration. Each module branch
// carries its own line(s) when it goes upstream:
//
//	contracts-module: contracts · industry-module: industry ·
//	animals: animals · map-pf-layers: pfFields, playerFields ·
//	strategy: strategy · history: history_<source>.
func init() {
	for name, path := range map[string]string{
		"animals":      "/api/animals",
		"industry":     "/api/industry",
		"contracts":    "/api/contracts",
		"pfFields":     "/api/pf/fields",
		"playerFields": "/api/fields/player",
		"myFields":     "/api/fields/mine",
		"strategy":     "/api/strategy",
	} {
		assistantEndpoints[name] = path
	}
	for _, s := range historySources {
		assistantEndpoints["history_"+s.name] = "/api/history/" + s.name
	}
}
