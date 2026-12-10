package repository

import (
	"errors"
	"time"

	"infinite-canvas/backend/internal/model"

	"gorm.io/gorm"
)

func (r *Repository) ExternalUser(issuer, subject string) (*model.User, error) {
	var identity model.ExternalIdentity
	if err := r.db.First(&identity, "issuer = ? AND subject = ?", issuer, subject).Error; err != nil {
		return nil, err
	}
	if identity.Status != "active" {
		return nil, errors.New("external identity revoked")
	}
	var user model.User
	if err := r.db.First(&user, "id = ?", identity.UserID).Error; err != nil {
		return nil, err
	}
	return &user, nil
}

func (r *Repository) ExternalIdentityForUser(userID string) (*model.ExternalIdentity, error) {
	var identity model.ExternalIdentity
	if err := r.db.First(&identity, "user_id = ?", userID).Error; err != nil {
		return nil, err
	}
	return &identity, nil
}

func (r *Repository) CreateExternalUser(user *model.User, issuer, subject, email, displayName string) error {
	return r.db.Transaction(func(tx *gorm.DB) error {
		if err := tx.Create(user).Error; err != nil {
			return err
		}
		now := time.Now()
		identity := model.ExternalIdentity{ID: user.ID, UserID: user.ID, Issuer: issuer, Subject: subject, EmailSnapshot: email, DisplayNameSnapshot: displayName, Status: "active", LastSeenAt: now, CreatedAt: now, UpdatedAt: now}
		return tx.Create(&identity).Error
	})
}
