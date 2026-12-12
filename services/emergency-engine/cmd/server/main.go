package main

import (
	"context"
	"errors"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"github.com/aarogyatwin/emergency-engine/internal/config"
	"github.com/aarogyatwin/emergency-engine/internal/db"
	"github.com/aarogyatwin/emergency-engine/internal/middleware"
	"github.com/aarogyatwin/emergency-engine/internal/ports"
	"github.com/aarogyatwin/emergency-engine/internal/server"
)

func main() {
	logger := middleware.NewPIISafeLogger()
	cfg := config.Load()

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	pool, err := db.NewPool(ctx, cfg.DatabaseURL)
	if err != nil {
		logger.Error("database_connect_failed", slog.String("error", err.Error()))
		os.Exit(1)
	}
	defer pool.Close()

	pqc, err := ports.NewCirclPQCAdapter(cfg.PQCDeterministicSeed, cfg.KMSLocalMasterKeyHex, "pqc-kms-v1")
	if err != nil {
		logger.Error("pqc_init_failed", slog.String("error", err.Error()))
		os.Exit(1)
	}

	mapsAdapter := ports.NewMockMapsAdapter("mock_mappls_corridor")
	telephonyAdapter := ports.NewMockTelephonyAdapter("mock_exotel")

	srv := server.New(server.Dependencies{
		Pool:      pool,
		Config:    cfg,
		Maps:      mapsAdapter,
		Telephony: telephonyAdapter,
		PQC:       pqc,
		Logger:    logger,
	})

	workerCtx, cancelWorkers := context.WithCancel(ctx)
	defer cancelWorkers()
	go srv.TimerWorker.RunLoop(workerCtx, time.Second)

	httpSrv := &http.Server{
		Addr:              ":" + cfg.Port,
		Handler:           srv.Router,
		ReadHeaderTimeout: 10 * time.Second,
		ReadTimeout:       15 * time.Second,
		WriteTimeout:      30 * time.Second,
		IdleTimeout:       60 * time.Second,
	}

	errCh := make(chan error, 1)
	go func() {
		logger.Info("emergency_engine_listening", slog.String("port", cfg.Port))
		if err := httpSrv.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
			errCh <- err
		}
	}()

	select {
	case <-ctx.Done():
		logger.Info("emergency_engine_shutting_down")
	case err := <-errCh:
		logger.Error("http_server_error", slog.String("error", err.Error()))
	}

	cancelWorkers()
	srv.WSHub.CloseAll()

	shutdownCtx, cancelShutdown := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancelShutdown()
	if err := httpSrv.Shutdown(shutdownCtx); err != nil {
		logger.Error("http_shutdown_error", slog.String("error", err.Error()))
	}
}
