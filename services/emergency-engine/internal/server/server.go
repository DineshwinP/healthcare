package server

import (
	"log/slog"
	"net/http"

	"github.com/aarogyatwin/emergency-engine/internal/beds"
	"github.com/aarogyatwin/emergency-engine/internal/blood"
	"github.com/aarogyatwin/emergency-engine/internal/config"
	"github.com/aarogyatwin/emergency-engine/internal/dispatch"
	"github.com/aarogyatwin/emergency-engine/internal/middleware"
	"github.com/aarogyatwin/emergency-engine/internal/ports"
	"github.com/aarogyatwin/emergency-engine/internal/sos"
	"github.com/aarogyatwin/emergency-engine/internal/workers"
	"github.com/aarogyatwin/emergency-engine/internal/ws"
	"github.com/go-chi/chi/v5"
	chimw "github.com/go-chi/chi/v5/middleware"
	"github.com/jackc/pgx/v5/pgxpool"
)

type Dependencies struct {
	Pool         *pgxpool.Pool
	Config       config.Config
	Maps         ports.MapsRoutingPort
	Telephony    ports.TelephonyBridgePort
	PQC          ports.PQCKeySignerPort
	DonorCounter blood.DonorCounterPort
	Logger       *slog.Logger
}

type Server struct {
	Router       chi.Router
	WSHub        *ws.Hub
	TimerWorker  *workers.TimerWorker
	BloodHandler *blood.Handler
}

func New(deps Dependencies) *Server {
	if deps.Logger == nil {
		deps.Logger = middleware.NewPIISafeLogger()
	}
	wsHub := ws.NewHub(deps.Pool, deps.Config.JWTAccessSecret)
	sosHandler := sos.NewHandler(deps.Pool, deps.Config, deps.Maps, deps.Telephony, deps.PQC, wsHub)
	dispatchHandler := dispatch.NewHandler(deps.Pool, deps.Config, deps.PQC, wsHub)
	bedsHandler := beds.NewHandler(deps.Pool, deps.Config, deps.PQC, wsHub)
	bloodHandler := blood.NewHandler(deps.Pool, deps.Config, deps.Telephony, wsHub, deps.DonorCounter)
	timerWorker := workers.NewTimerWorker(deps.Pool, deps.Config, deps.Telephony, wsHub, deps.DonorCounter, deps.Logger)

	r := chi.NewRouter()
	r.Use(chimw.Recoverer)
	r.Use(corsMiddleware)
	r.Use(middleware.RequestLogger(deps.Logger))

	r.Get("/healthz", func(w http.ResponseWriter, r *http.Request) {
		if err := deps.Pool.Ping(r.Context()); err != nil {
			middleware.WriteJSON(w, http.StatusServiceUnavailable, map[string]any{"status": "unhealthy"})
			return
		}
		middleware.WriteJSON(w, http.StatusOK, map[string]any{"status": "ok", "service": "emergency-engine"})
	})

	r.Get("/v2/ws", wsHub.HandleWS)

	sosHandler.RegisterRoutes(r)
	dispatchHandler.RegisterRoutes(r)
	bedsHandler.RegisterRoutes(r)
	bloodHandler.RegisterRoutes(r)

	return &Server{
		Router:       r,
		WSHub:        wsHub,
		TimerWorker:  timerWorker,
		BloodHandler: bloodHandler,
	}
}

func corsMiddleware(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Access-Control-Allow-Origin", "*")
		w.Header().Set("Access-Control-Allow-Methods", "GET, POST, PATCH, PUT, DELETE, OPTIONS")
		w.Header().Set("Access-Control-Allow-Headers", "Content-Type, Authorization, Idempotency-Key, X-Correlation-Id, X-Tenant-Id, X-Case-Receipt, If-Match")
		if r.Method == http.MethodOptions {
			w.WriteHeader(http.StatusNoContent)
			return
		}
		next.ServeHTTP(w, r)
	})
}
