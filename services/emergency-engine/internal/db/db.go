package db

import (
	"context"
	"fmt"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

// NewPool creates a configured pgxpool against PostgreSQL 16 + PostGIS.
func NewPool(ctx context.Context, databaseURL string) (*pgxpool.Pool, error) {
	cfg, err := pgxpool.ParseConfig(databaseURL)
	if err != nil {
		return nil, fmt.Errorf("parse database url: %w", err)
	}
	cfg.MaxConns = 32
	cfg.MinConns = 2
	pool, err := pgxpool.NewWithConfig(ctx, cfg)
	if err != nil {
		return nil, fmt.Errorf("connect pgxpool: %w", err)
	}
	return pool, nil
}

func beginTenantTx(ctx context.Context, pool *pgxpool.Pool, tenantID, actorID string) (pgx.Tx, error) {
	tx, err := pool.BeginTx(ctx, pgx.TxOptions{})
	if err != nil {
		return nil, err
	}
	if _, err := tx.Exec(ctx, "SET LOCAL ROLE aarogya_app"); err != nil {
		_ = tx.Rollback(context.Background())
		return nil, fmt.Errorf("set local role: %w", err)
	}
	if _, err := tx.Exec(
		ctx,
		`SELECT set_config('app.current_tenant_id', $1, true),
		        set_config('app.current_actor_id', $2, true),
		        set_config('app.bypass_rls', 'false', true)`,
		tenantID,
		actorID,
	); err != nil {
		_ = tx.Rollback(context.Background())
		return nil, fmt.Errorf("set tenant config: %w", err)
	}
	return tx, nil
}

// WithTenantTx executes fn inside a PostgreSQL transaction enforcing non-superuser RLS
// via SET LOCAL ROLE aarogya_app, app.current_tenant_id, and app.current_actor_id.
func WithTenantTx[T any](
	ctx context.Context,
	pool *pgxpool.Pool,
	tenantID string,
	actorID string,
	fn func(ctx context.Context, tx pgx.Tx) (T, error),
) (T, error) {
	var zero T
	tx, err := beginTenantTx(ctx, pool, tenantID, actorID)
	if err != nil {
		return zero, err
	}
	defer func() {
		_ = tx.Rollback(context.Background())
	}()

	out, err := fn(ctx, tx)
	if err != nil {
		return zero, err
	}

	if err := tx.Commit(ctx); err != nil {
		return zero, err
	}
	return out, nil
}

// WithTenantIdemTx executes an idempotent handler closure returning (status, body, replayed, err)
// inside a strict non-superuser RLS transaction.
func WithTenantIdemTx[T any](
	ctx context.Context,
	pool *pgxpool.Pool,
	tenantID string,
	actorID string,
	fn func(ctx context.Context, tx pgx.Tx) (int, T, bool, error),
) (int, T, bool, error) {
	var zero T
	tx, err := beginTenantTx(ctx, pool, tenantID, actorID)
	if err != nil {
		return 0, zero, false, err
	}
	defer func() {
		_ = tx.Rollback(context.Background())
	}()

	status, out, replayed, err := fn(ctx, tx)
	if err != nil {
		return 0, zero, false, err
	}

	if err := tx.Commit(ctx); err != nil {
		return 0, zero, false, err
	}
	return status, out, replayed, nil
}

// WithSystemTx executes fn inside a PostgreSQL transaction setting app.bypass_rls = 'true'
// for anonymous intake, cross-tenant lookup, and durable UTC background sweeps.
func WithSystemTx[T any](
	ctx context.Context,
	pool *pgxpool.Pool,
	fn func(ctx context.Context, tx pgx.Tx) (T, error),
) (T, error) {
	var zero T
	tx, err := pool.BeginTx(ctx, pgx.TxOptions{})
	if err != nil {
		return zero, err
	}
	defer func() {
		_ = tx.Rollback(context.Background())
	}()

	if _, err := tx.Exec(ctx, "SELECT set_config('app.bypass_rls', 'true', true)"); err != nil {
		return zero, fmt.Errorf("set system rls bypass: %w", err)
	}

	out, err := fn(ctx, tx)
	if err != nil {
		return zero, err
	}

	if err := tx.Commit(ctx); err != nil {
		return zero, err
	}
	return out, nil
}
