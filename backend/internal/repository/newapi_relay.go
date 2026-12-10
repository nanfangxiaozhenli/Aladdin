package repository

import (
	"time"

	"infinite-canvas/backend/internal/model"

	"gorm.io/gorm/clause"
)

func (r *Repository) NewAPIRelaySubmission(userID, requestKey string) (*model.NewAPIRelaySubmission, error) {
	var submission model.NewAPIRelaySubmission
	err := r.db.Where("user_id = ? AND request_key = ?", userID, requestKey).First(&submission).Error
	return &submission, err
}

func (r *Repository) NewAPIRelayByID(userID, taskID string) (*model.NewAPIRelaySubmission, error) {
	var submission model.NewAPIRelaySubmission
	err := r.db.Where("user_id = ? AND id = ?", userID, taskID).First(&submission).Error
	return &submission, err
}

func (r *Repository) CreateNewAPIRelaySubmission(submission *model.NewAPIRelaySubmission) (*model.NewAPIRelaySubmission, error) {
	if err := r.db.Clauses(clause.OnConflict{DoNothing: true}).Create(submission).Error; err != nil {
		return nil, err
	}
	return r.NewAPIRelaySubmission(submission.UserID, submission.RequestKey)
}

func (r *Repository) AdvanceNewAPIRelay(submission *model.NewAPIRelaySubmission, from string, fields map[string]any) (bool, error) {
	fields["updated_at"] = time.Now()
	result := r.db.Model(&model.NewAPIRelaySubmission{}).Where("id = ? AND user_id = ? AND state = ?", submission.ID, submission.UserID, from).Updates(fields)
	return result.RowsAffected == 1, result.Error
}

func (r *Repository) SaveNewAPIRelayStatus(submission *model.NewAPIRelaySubmission, fields map[string]any) (bool, error) {
	result := r.db.Model(&model.NewAPIRelaySubmission{}).Where("id = ? AND user_id = ? AND state = ?", submission.ID, submission.UserID, submission.State).Updates(fields)
	return result.RowsAffected == 1, result.Error
}

func (r *Repository) ActiveExternalIdentity(userID, issuer string) (*model.ExternalIdentity, error) {
	var identity model.ExternalIdentity
	err := r.db.Where("user_id = ? AND issuer = ? AND status = ?", userID, issuer, "active").First(&identity).Error
	return &identity, err
}
