from django.contrib import admin
from django.urls import path

from mainapp import views as main_views
from userapp import views as user_views

urlpatterns = [
    path("admin/", admin.site.urls),
    # Public landing page (Celora Studio)
    path("", main_views.home, name="home"),
    path("about", main_views.about, name="about"),
    path("contact", main_views.contact, name="contact"),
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
    # Private HMAC-signed, expiring media/output file delivery (replaces public /media & /output)
    path("api/file/<str:signed_token>", user_views.api_signed_file, name="api_signed_file"),
    # Conversion Studio JSON APIs
    path("api/styles", user_views.api_styles, name="api_styles"),
    path("api/image", user_views.api_image_convert, name="api_image_convert"),
    path("api/video", user_views.api_video_convert, name="api_video_convert"),
    path("api/gif", user_views.api_gif_convert, name="api_gif_convert"),
    # Legacy routes (redirected / protected)
    path("user-login", user_views.user_login, name="user_login"),
    path("user-register", user_views.user_register, name="user_register"),
    path("log-out", user_views.log_out, name="log_out"),
    path("forget-password", user_views.forget_password, name="forget_password"),
    path("reset-password/<str:id>/", user_views.reset_password, name="reset_password"),
    path("change-password", user_views.change_password, name="change_password"),
    path("base", user_views.base, name="base"),
    path("myprofile", user_views.myprofile, name="myprofile"),
    path("image-convert", user_views.image_convert, name="image_convert"),
    path("image-result/<int:id>/<str:fil>/<str:auto>", user_views.image_result, name="image_result"),
    path("video-convert", user_views.video_convert, name="video_convert"),
    path("video-result/<int:id>/<str:fil>", user_views.video_result, name="video_result"),
    path("gif-convert", user_views.gif_convert, name="gif_convert"),
    path("gif-result/<int:id>/<str:fil>", user_views.gif_result, name="gif_result"),
]
