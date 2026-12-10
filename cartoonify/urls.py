from django.conf import settings
from django.contrib import admin
from django.urls import path
from django.views.generic import RedirectView

from mainapp import views as main_views
from userapp import views as user_views

_ADMIN_PATH = getattr(settings, "ADMIN_URL_PATH", "admin/").lstrip("/")

urlpatterns = [
    path(f"{_ADMIN_PATH}login/", user_views.rate_limited_admin_login, name="admin_login_guarded"),
    path(_ADMIN_PATH, admin.site.urls),
    # Single Celora Studio Interface
    path("favicon.ico", RedirectView.as_view(url="/static/favicon.ico", permanent=True)),
    path("", main_views.home, name="home"),
    path("health", main_views.health, name="health"),
    # Secure Mobile & Web Auth (Email 6-digit OTP + SHA-256 hashed Bearer tokens)
    path("api/auth/send-otp", user_views.api_auth_send_otp, name="api_auth_send_otp"),
    path("api/auth/register", user_views.api_auth_register, name="api_auth_register"),
    path("api/auth/login", user_views.api_auth_login, name="api_auth_login"),
    path("api/auth/me", user_views.api_auth_me, name="api_auth_me"),
    path("api/auth/logout", user_views.api_auth_logout, name="api_auth_logout"),
    path("api/auth/forgot-password", user_views.api_auth_forgot_password, name="api_auth_forgot_password"),
    path("api/auth/reset-password", user_views.api_auth_reset_password, name="api_auth_reset_password"),
    path("api/auth/delete-account", user_views.api_auth_delete_account, name="api_auth_delete_account"),
    path("api/history", user_views.api_history, name="api_history"),
    path("api/job/<str:job_id>/cancel", user_views.api_job_cancel, name="api_job_cancel"),
    # Persistent DB-backed Async Job Progress (0-100%)
    path("api/job/<str:job_id>", user_views.api_job_status, name="api_job_status"),
    # Private HMAC-signed, expiring media/output file delivery with HTTP Range support
    path("api/file/<str:signed_token>", user_views.api_signed_file, name="api_signed_file"),
    # Conversion Studio JSON APIs
    path("api/app/version", user_views.api_app_version, name="api_app_version"),
    path("api/waitlist", user_views.api_pro_waitlist, name="api_pro_waitlist"),
    path("api/styles", user_views.api_styles, name="api_styles"),
    path("api/image", user_views.api_image_convert, name="api_image_convert"),
    path("api/video", user_views.api_video_convert, name="api_video_convert"),
    path("api/gif", user_views.api_gif_convert, name="api_gif_convert"),
    # Retired legacy Cartoonify Studio routes -> redirect cleanly to Celora Studio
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
