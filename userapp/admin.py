from django.conf import settings
from django.contrib import admin
from userapp.models import (
    ConversionJob,
    Gif_c,
    Image_c,
    MobileAuthToken,
    MyUser,
    ProWaitlist,
    Profile,
    TermsAcceptance,
    UserActivityLog,
    Video_c,
)

# Unmistakable environment indicator in Django Admin (Data-Loss Control #02)
if getattr(settings, "DEBUG", False):
    admin.site.site_header = "LOCAL DEV — Celora Admin"
    admin.site.site_title = "LOCAL DEV — Celora"
    admin.site.index_title = "Local Development Environment"
else:
    admin.site.site_header = "LIVE PRODUCTION — Celora Admin"
    admin.site.site_title = "LIVE PRODUCTION — Celora"
    admin.site.index_title = "⚠️ LIVE PRODUCTION DATABASE — Proceed With Caution"


@admin.register(MyUser)
class MyUserAdmin(admin.ModelAdmin):
    list_display = ("email", "fullname", "is_admin", "is_active", "is_pro", "pro_expires_at", "last_login")
    list_filter = ("is_admin", "is_active", "is_pro")
    search_fields = ("email", "fullname")


@admin.register(UserActivityLog)
class UserActivityLogAdmin(admin.ModelAdmin):
    list_display = ("created_at", "event_type", "email", "ip_address", "device_name", "detail")
    list_filter = ("event_type",)
    search_fields = ("email", "ip_address", "detail")


@admin.register(ConversionJob)
class ConversionJobAdmin(admin.ModelAdmin):
    list_display = ("job_id", "owner", "status", "created_at", "deleted_at")
    list_filter = ("status", "deleted_at")
    search_fields = ("job_id", "owner__email")


@admin.register(TermsAcceptance)
class TermsAcceptanceAdmin(admin.ModelAdmin):
    """Append-only compliance ledger: read-only in Django Admin."""
    list_display = ("accepted_at", "email", "doc_type", "version", "method", "ip_address")
    list_filter = ("doc_type", "version", "method")
    search_fields = ("email", "ip_address")
    readonly_fields = ("user", "email", "doc_type", "version", "method", "ip_address", "accepted_at")

    def has_add_permission(self, request):
        return False

    def has_change_permission(self, request, obj=None):
        return False

    def has_delete_permission(self, request, obj=None):
        return False


admin.site.register(Profile)
admin.site.register(Image_c)
admin.site.register(Video_c)
admin.site.register(Gif_c)
admin.site.register(ProWaitlist)
admin.site.register(MobileAuthToken)
