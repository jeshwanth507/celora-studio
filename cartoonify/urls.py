from django.conf import settings
from django.contrib import admin
from django.urls import path
from django.views.generic import RedirectView

from mainapp import views as main_views
from userapp import views as user_views
from userapp import owner_views

_ADMIN_PATH = getattr(settings, "ADMIN_URL_PATH", "admin/").lstrip("/")
_OWNER_PATH = getattr(settings, "OWNER_DASHBOARD_PATH", "celora-command/").lstrip("/")

urlpatterns = [
    path(f"{_ADMIN_PATH}login/", user_views.rate_limited_admin_login, name="admin_login_guarded"),
    path(_ADMIN_PATH, admin.site.urls),
    # Strictly Private Owner Command Center (returns 404 to non-admins)
    path(_OWNER_PATH, owner_views.owner_dashboard_page, name="owner_dashboard"),
    path("api/owner/overview", owner_views.api_owner_overview, name="api_owner_overview"),
    path("api/owner/users", owner_views.api_owner_users, name="api_owner_users"),
    path("api/owner/users/<int:user_id>", owner_views.api_owner_user_detail, name="api_owner_user_detail"),
    path("api/owner/users/<int:user_id>/action", owner_views.api_owner_user_action, name="api_owner_user_action"),
    path("api/owner/activity", owner_views.api_owner_activity, name="api_owner_activity"),
    path("api/owner/creations", owner_views.api_owner_creations, name="api_owner_creations"),
    path("api/owner/sessions", owner_views.api_owner_sessions, name="api_owner_sessions"),
    path("api/owner/sessions/<int:token_id>/revoke", owner_views.api_owner_revoke_session, name="api_owner_revoke_session"),
    path("api/owner/waitlist", owner_views.api_owner_waitlist, name="api_owner_waitlist"),
    path("api/owner/export/<str:kind>.csv", owner_views.api_owner_export_csv, name="api_owner_export_csv"),
    path("api/owner/health-probe", owner_views.api_owner_health_probe, name="api_owner_health_probe"),
    path("api/owner/sessions/revoke-expired", owner_views.api_owner_revoke_expired_sessions, name="api_owner_revoke_expired_sessions"),
    path("api/owner/jobs/purge-stale", owner_views.api_owner_purge_stale_jobs, name="api_owner_purge_stale_jobs"),
    path("api/owner/creations/<str:job_id>/delete", owner_views.api_owner_delete_creation, name="api_owner_delete_creation"),
    # Celora & CeloraPRO Public & Studio Routes
    path("favicon.ico", RedirectView.as_view(url="/static/favicon.ico", permanent=True)),
    path("robots.txt", main_views.robots_txt, name="robots_txt"),
    path("sitemap.xml", main_views.sitemap_xml, name="sitemap_xml"),
    path("", main_views.home, name="home"),
    path("studio/", main_views.studio, name="studio"),
    path("studio", RedirectView.as_view(url="/studio/", permanent=False)),
    path("terms/", main_views.terms, name="terms"),
    path("terms", RedirectView.as_view(url="/terms/", permanent=False)),
    path("privacy/", main_views.privacy, name="privacy"),
    path("privacy", RedirectView.as_view(url="/privacy/", permanent=False)),
    path("refunds/", main_views.refunds, name="refunds"),
    path("refunds", RedirectView.as_view(url="/refunds/", permanent=False)),
    path("contact/", main_views.contact, name="contact"),
    path("contact", RedirectView.as_view(url="/contact/", permanent=False)),
    path("notices/", main_views.notices, name="notices"),
    path("notices", RedirectView.as_view(url="/notices/", permanent=False)),
    path("health", main_views.health, name="health"),
    # Secure Mobile & Web Auth (Email 6-digit OTP + SHA-256 hashed Bearer tokens)
    path("api/auth/send-otp", user_views.api_auth_send_otp, name="api_auth_send_otp"),
    path("api/auth/register", user_views.api_auth_register, name="api_auth_register"),
    path("api/auth/login", user_views.api_auth_login, name="api_auth_login"),
    path("api/auth/google", user_views.api_auth_google, name="api_auth_google"),
    path("api/auth/me", user_views.api_auth_me, name="api_auth_me"),
    path("api/auth/logout", user_views.api_auth_logout, name="api_auth_logout"),
    path("api/auth/forgot-password", user_views.api_auth_forgot_password, name="api_auth_forgot_password"),
    path("api/auth/reset-password", user_views.api_auth_reset_password, name="api_auth_reset_password"),
    path("api/auth/delete-account", user_views.api_auth_delete_account, name="api_auth_delete_account"),
    path("api/account/export", user_views.api_account_export, name="api_account_export"),
    path("api/history", user_views.api_history, name="api_history"),
    path("api/creations/save", user_views.api_creations_save, name="api_creations_save"),
    path("api/creations/batch-delete", user_views.api_creations_batch_delete, name="api_creations_batch_delete"),
    path("api/creations/trash", user_views.api_creations_trash, name="api_creations_trash"),
    path("api/creations/trash/empty", user_views.api_creations_trash_empty, name="api_creations_trash_empty"),
    path("api/creations/<str:job_id>/restore", user_views.api_creation_restore, name="api_creation_restore"),
    path("api/creations/<str:job_id>", user_views.api_creation_delete, name="api_creation_delete"),
    path("api/video/generate", user_views.api_video_generate, name="api_video_generate"),
    path("api/job/<str:job_id>/cancel", user_views.api_job_cancel, name="api_job_cancel"),
    # Persistent DB-backed Async Job Progress (0-100%)
    path("api/job/<str:job_id>", user_views.api_job_status, name="api_job_status"),
    # Private HMAC-signed, expiring media/output file delivery with HTTP Range support
    path("api/file/<str:signed_token>", user_views.api_signed_file, name="api_signed_file"),
    # Conversion Studio JSON APIs
    path("api/app/version", user_views.api_app_version, name="api_app_version"),
    path("download/android", user_views.download_android_apk, name="download_android_apk"),
    path("api/waitlist", user_views.api_pro_waitlist, name="api_pro_waitlist"),
    path("api/referral/status", user_views.api_referral_status, name="api_referral_status"),
    path("api/referral/redeem", user_views.api_referral_redeem, name="api_referral_redeem"),
    path("api/feedback", user_views.api_submit_feedback, name="api_submit_feedback"),
    path("api/styles", user_views.api_styles, name="api_styles"),
    path("api/image", user_views.api_image_convert, name="api_image_convert"),
    path("api/inpaint", user_views.api_inpaint_remove, name="api_inpaint_remove"),
    path("api/mask/auto", user_views.api_auto_mask, name="api_auto_mask"),
    path("api/retouch", user_views.api_portrait_retouch, name="api_portrait_retouch"),
    path("api/expand", user_views.api_generative_expand, name="api_generative_expand"),
    path("api/upscale", user_views.api_upscale, name="api_upscale"),
    path("api/bg-remove", user_views.api_bg_remove, name="api_bg_remove"),
    path("api/video", user_views.api_video_convert, name="api_video_convert"),
    path("api/gif", user_views.api_gif_convert, name="api_gif_convert"),
    # Retired legacy routes -> redirect cleanly to Celora Studio
    path("about", RedirectView.as_view(url="/", permanent=False)),
    path("contact", RedirectView.as_view(url="/", permanent=False)),
    path("user-login", RedirectView.as_view(url="/", permanent=False)),
    path("user-register", RedirectView.as_view(url="/", permanent=False)),
    path("log-out", RedirectView.as_view(url="/", permanent=False)),
    path("forget-password", RedirectView.as_view(url="/", permanent=False)),
    path("reset-password/<str:id>/", RedirectView.as_view(url="/", permanent=False)),
    path("change-password", RedirectView.as_view(url="/", permanent=False)),
    path("base", RedirectView.as_view(url="/", permanent=False)),
    path("myprofile", RedirectView.as_view(url="/", permanent=False)),
    path("image-convert", RedirectView.as_view(url="/", permanent=False)),
    path("video-convert", RedirectView.as_view(url="/", permanent=False)),
    path("gif-convert", RedirectView.as_view(url="/", permanent=False)),
]
