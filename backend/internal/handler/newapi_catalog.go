package handler

import (
	"encoding/json"
	"errors"
	"mime/multipart"
	"net/http"
	"strings"

	"infinite-canvas/backend/internal/service"

	"github.com/gin-gonic/gin"
	"gorm.io/gorm"
)

func RegisterNewAPICatalogRoutes(r *gin.RouterGroup, svc *service.Service) {
	r.GET("/newapi/catalog", func(c *gin.Context) {
		user, err := currentUser(c, svc)
		if err != nil {
			failService(c, err)
			return
		}
		catalog, err := svc.NewAPICatalog(c.Request.Context(), user, strings.TrimSpace(c.Query("capability")), strings.TrimSpace(c.Query("status")))
		if err != nil {
			failService(c, err)
			return
		}
		ok(c, catalog)
	})

	r.GET("/newapi/catalog/offerings/:offeringId", func(c *gin.Context) {
		user, err := currentUser(c, svc)
		if err != nil {
			failService(c, err)
			return
		}
		offering, err := svc.NewAPICatalogOffering(c.Request.Context(), user, c.Param("offeringId"))
		if err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				fail(c, http.StatusNotFound, errors.New("模型 offering 不存在"))
				return
			}
			failService(c, err)
			return
		}
		ok(c, offering)
	})

	r.POST("/newapi/images", func(c *gin.Context) {
		user, err := currentUser(c, svc)
		if err != nil {
			failService(c, err)
			return
		}
		c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 64<<10)
		var request service.NewAPIImageCreateRequest
		if err := c.ShouldBindJSON(&request); err != nil {
			fail(c, http.StatusBadRequest, errors.New("图片请求格式错误"))
			return
		}
		result, err := svc.CreateNewAPIImage(c.Request.Context(), user, request)
		if err != nil {
			failService(c, err)
			return
		}
		if len(result.Response) == 0 {
			ok(c, gin.H{"submission": result.Submission, "response": nil})
			return
		}
		var response any
		if err := json.Unmarshal(result.Response, &response); err != nil {
			fail(c, http.StatusBadGateway, errors.New("上游图片响应格式错误"))
			return
		}
		ok(c, gin.H{"submission": result.Submission, "response": response})
	})
	r.POST("/newapi/images/edits", func(c *gin.Context) {
		user, err := currentUser(c, svc)
		if err != nil {
			failService(c, err)
			return
		}
		c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 64<<20)
		if err := c.Request.ParseMultipartForm(64 << 20); err != nil {
			fail(c, http.StatusBadRequest, errors.New("图片编辑请求格式错误"))
			return
		}
		files := append([]*multipart.FileHeader{}, c.Request.MultipartForm.File["image[]"]...)
		files = append(files, c.Request.MultipartForm.File["image"]...)
		request := service.NewAPIImageEditRequest{OfferingID: c.PostForm("offeringId"), Prompt: c.PostForm("prompt"), Size: c.PostForm("size"), Quality: c.PostForm("quality"), ResponseFormat: c.PostForm("response_format")}
		result, err := svc.CreateNewAPIImageEdit(c.Request.Context(), user, request, files)
		if err != nil {
			failService(c, err)
			return
		}
		if len(result.Response) == 0 {
			ok(c, gin.H{"submission": result.Submission, "response": nil})
			return
		}
		var response any
		if err := json.Unmarshal(result.Response, &response); err != nil {
			fail(c, http.StatusBadGateway, errors.New("上游图片响应格式错误"))
			return
		}
		ok(c, gin.H{"submission": result.Submission, "response": response})
	})
	r.GET("/newapi/images/:taskId", func(c *gin.Context) {
		user, err := currentUser(c, svc)
		if err != nil {
			failService(c, err)
			return
		}
		submission, err := svc.QueryNewAPIDoubao(c.Request.Context(), user.ID, c.Param("taskId"))
		if err != nil {
			failService(c, err)
			return
		}
		if submission.Capability != "image" {
			fail(c, http.StatusNotFound, errors.New("图片任务不存在"))
			return
		}
		ok(c, submission)
	})
}
