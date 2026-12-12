package events

import (
	"context"
	"fmt"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
)

// AppendOutboxEvent writes a strictly non-PII outbox envelope containing opaque UUID references only (INV-09).
func AppendOutboxEvent(
	ctx context.Context,
	tx pgx.Tx,
	tenantID string,
	aggregateID string,
	topic string,
	sequence int64,
	payloadRef string,
	correlationID string,
) error {
	if sequence <= 0 {
		sequence = 1
	}
	if correlationID == "" {
		correlationID = uuid.NewString()
	}
	_, err := tx.Exec(
		ctx,
		`INSERT INTO outbox_events
		  (tenant_id, aggregate_id, topic, sequence, payload_ref, schema_version, correlation_id)
		 VALUES ($1, $2, $3, $4, $5, '1', $6)`,
		tenantID,
		aggregateID,
		topic,
		sequence,
		payloadRef,
		correlationID,
	)
	if err != nil {
		return fmt.Errorf("append outbox event %s: %w", topic, err)
	}
	return nil
}

// RecordICTAudit writes an immutable 180-day India-region audit log row referencing an opaque WORM key (INV-10, INV-09).
func RecordICTAudit(
	ctx context.Context,
	tx pgx.Tx,
	tenantID string,
	correlationID string,
	actorID *string,
	action string,
	outcome string,
	resourceRef string,
) error {
	if correlationID == "" {
		correlationID = uuid.NewString()
	}
	wormKey := fmt.Sprintf("in-worm/emergency/%s/%s/%s.json", tenantID, action, resourceRef)
	_, err := tx.Exec(
		ctx,
		`INSERT INTO ict_audit_logs
		  (tenant_id, region_code, correlation_id, actor_id, action, outcome, worm_object_key)
		 VALUES ($1, 'IN', $2, $3, $4, $5, $6)`,
		tenantID,
		correlationID,
		actorID,
		action,
		outcome,
		wormKey,
	)
	if err != nil {
		return fmt.Errorf("record ict audit %s: %w", action, err)
	}
	return nil
}

// RecordAccessEvent writes an immutable access audit row in access_events (INV-08).
func RecordAccessEvent(
	ctx context.Context,
	tx pgx.Tx,
	tenantID string,
	actorID *string,
	role string,
	subjectMemberID *string,
	grantID *string,
	resourceType string,
	resourceID string,
	action string,
	outcome string,
	correlationID string,
) error {
	if correlationID == "" {
		correlationID = uuid.NewString()
	}
	_, err := tx.Exec(
		ctx,
		`INSERT INTO access_events
		  (tenant_id, actor_id, role, subject_member_id, grant_id, resource_type, resource_id, action, outcome, correlation_id)
		 VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
		tenantID,
		actorID,
		role,
		subjectMemberID,
		grantID,
		resourceType,
		resourceID,
		action,
		outcome,
		correlationID,
	)
	if err != nil {
		return fmt.Errorf("record access event %s/%s: %w", resourceType, action, err)
	}
	return nil
}
