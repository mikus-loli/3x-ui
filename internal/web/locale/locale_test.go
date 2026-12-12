package locale

import (
	"net/http"
	"net/http/httptest"
	"sync"
	"testing"
	"testing/fstest"

	"github.com/gin-gonic/gin"
)

type fixedLang string

func (l fixedLang) GetTgLang() (string, error) { return string(l), nil }

// The Telegram bot re-runs InitLocalizer while the panel serves requests; a request must
// never read the bundle while it is being filled (a concurrent map access kills the process).
func TestInitLocalizerWhileServingRequests(t *testing.T) {
	gin.SetMode(gin.TestMode)
	translations := fstest.MapFS{"translation/en_US.json": {Data: []byte(`{"hello": "Hello"}`)}}
	engine := gin.New()
	engine.Use(LocalizerMiddleware())
	engine.GET("/", func(c *gin.Context) { c.String(http.StatusOK, I18nForLang("en-US", "hello")) })

	var wg sync.WaitGroup
	wg.Go(func() {
		for range 200 {
			if err := InitLocalizer(translations, fixedLang("en-US")); err != nil {
				t.Errorf("InitLocalizer: %v", err)
				return
			}
		}
	})
	for range 4 {
		wg.Go(func() {
			for range 200 {
				engine.ServeHTTP(httptest.NewRecorder(), httptest.NewRequest(http.MethodGet, "/", nil))
			}
		})
	}
	wg.Wait()
	rec := httptest.NewRecorder()
	engine.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/", nil))
	if rec.Body.String() != "Hello" {
		t.Fatalf("after re-initialisation the bundle answers %q, want Hello", rec.Body.String())
	}
}

// The node delete-blocked toast interpolates the attached-inbound count; a
// literal {{.count}} would mean the template data never reached the renderer.
func TestDeleteBlockedLocalizesWithCount(t *testing.T) {
	translations := fstest.MapFS{"translation/zh-CN.json": {Data: []byte(`{"pages":{"nodes":{"deleteBlocked":"无法删除节点：仍有 {{.count}} 个入站关联到它，请先分离或删除。"}}}`)}}
	if err := InitLocalizer(translations, fixedLang("zh-CN")); err != nil {
		t.Fatalf("InitLocalizer: %v", err)
	}
	got := I18nForLang("zh-CN", "pages.nodes.deleteBlocked", "count==1")
	want := "无法删除节点：仍有 1 个入站关联到它，请先分离或删除。"
	if got != want {
		t.Fatalf("deleteBlocked rendered %q, want %q", got, want)
	}
}
