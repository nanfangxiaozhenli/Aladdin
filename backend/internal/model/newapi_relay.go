package model

import "time"

type NewAPIRelaySubmission struct {
	ID             string    `json:"taskId" gorm:"primaryKey;size:128"`
	UserID         string    `json:"-" gorm:"size:36;not null;uniqueIndex:idx_newapi_relay_user_key,priority:1"`
	ExternalUserID int       `json:"-" gorm:"not null"`
	RequestKey     string    `json:"-" gorm:"size:128;not null;uniqueIndex:idx_newapi_relay_user_key,priority:2"`
	PayloadSHA256  string    `json:"-" gorm:"size:64;not null"`
	Model          string    `json:"model" gorm:"size:191;not null"`
	Capability     string    `json:"capability" gorm:"size:32;not null;default:'task'"`
	OfferingID     string    `json:"offeringId,omitempty" gorm:"size:128;index"`
	MaxQuota       int       `json:"-" gorm:"not null"`
	ExpiresAt      time.Time `json:"-" gorm:"not null"`
	DelegationID   string    `json:"delegationId,omitempty" gorm:"size:64"`
	NativeTaskID   string    `json:"nativeTaskId,omitempty" gorm:"size:128"`
	UpstreamTaskID string    `json:"upstreamTaskId,omitempty" gorm:"size:191"`
	State          string    `json:"state" gorm:"size:24;not null"`
	NativeStatus   string    `json:"nativeStatus,omitempty" gorm:"size:32"`
	NativeQuota    int       `json:"nativeQuota"`
	CreatedAt      time.Time `json:"createdAt"`
	UpdatedAt      time.Time `json:"updatedAt"`
}
