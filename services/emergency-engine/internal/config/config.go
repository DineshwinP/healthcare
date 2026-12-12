package config

import (
	"os"
)

// Config holds runtime configuration for services/emergency-engine.
type Config struct {
	DatabaseURL          string
	Port                 string
	JWTAccessSecret      string
	KMSLocalMasterKeyHex string
	PQCDeterministicSeed string
	LiveKitURL           string
	LiveKitAPIKey        string
	LiveKitAPISecret     string
	DataRegion           string
}

// Load reads configuration from environment variables with safe local dev defaults.
func Load() Config {
	return Config{
		DatabaseURL:          envOrDefault("DATABASE_URL", "postgresql://aarogya:aarogya_dev@localhost:5432/aarogyatwin"),
		Port:                 envOrDefault("EMERGENCY_ENGINE_PORT", "4100"),
		JWTAccessSecret:      envOrDefault("JWT_ACCESS_SECRET", "aarogya_dev_jwt_secret_change_in_prod_32bytes_min"),
		KMSLocalMasterKeyHex: envOrDefault("KMS_LOCAL_MASTER_KEY_HEX", "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"),
		PQCDeterministicSeed: envOrDefault("PQC_DETERMINISTIC_SEED_HEX", "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"),
		LiveKitURL:           envOrDefault("LIVEKIT_URL", "ws://localhost:7880"),
		LiveKitAPIKey:        envOrDefault("LIVEKIT_API_KEY", "devkey"),
		LiveKitAPISecret:     envOrDefault("LIVEKIT_API_SECRET", "secret"),
		DataRegion:           envOrDefault("DATA_REGION", "IN"),
	}
}

func envOrDefault(key, fallback string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return fallback
}
