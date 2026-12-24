from django.db import models
from django.utils import timezone
from django.contrib.auth.models import BaseUserManager, AbstractBaseUser


class MyUserManager(BaseUserManager):
    def create_user(self, email, password=None):
        if not email:
            raise ValueError("Users must have an email address")
        user = self.model(email=self.normalize_email(email))
        user.set_password(password)
        user.save(using=self._db)
        return user

    def create_superuser(self, email, password=None):
        user = self.create_user(email, password=password)
        user.is_admin = True
        user.save(using=self._db)
        return user


class MyUser(AbstractBaseUser):
    email = models.EmailField(verbose_name="email address", max_length=255, unique=True)
    fullname = models.CharField(db_column="Full Name", max_length=100, default="")
    contact = models.CharField(db_column="Contact", max_length=100, default="")
    city = models.CharField(db_column="City", max_length=100, default="")
    image = models.ImageField(
        db_column="Profile Picture", upload_to="images", blank=True, null=True
    )
    is_active = models.BooleanField(default=True)
    is_admin = models.BooleanField(default=False)
    is_pro = models.BooleanField(default=False)
    pro_expires_at = models.DateTimeField(null=True, blank=True)
    pro_granted_at = models.DateTimeField(null=True, blank=True)
    pro_granted_by = models.CharField(max_length=255, blank=True, default="")
    referral_code = models.CharField(max_length=16, unique=True, null=True, blank=True)
    referred_by = models.ForeignKey(
        "self", null=True, blank=True, on_delete=models.SET_NULL, related_name="referrals"
    )
    referral_count = models.PositiveIntegerField(default=0)
    google_sub = models.CharField(max_length=128, unique=True, null=True, blank=True, db_index=True)

    objects = MyUserManager()
    USERNAME_FIELD = "email"

    def __str__(self):
        return self.email

    def has_perm(self, perm, obj=None):
        return bool(self.is_active and self.is_admin)

    def has_module_perms(self, app_label):
        return bool(self.is_active and self.is_admin)


    def ensure_referral_code(self) -> str:
        if self.referral_code:
            return self.referral_code
        import secrets
        alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
        for _ in range(12):
            code = "CL" + "".join(secrets.choice(alphabet) for _ in range(6))
            if not MyUser.objects.filter(referral_code=code).exists():
                self.referral_code = code
                if self.pk:
                    MyUser.objects.filter(pk=self.pk).update(referral_code=code)
                return code
        return self.referral_code or "CELORA01"

    @property
    def is_staff(self):
        return self.is_admin

    @property
    def has_active_pro(self):
        if self.is_admin:
            return True
        if not self.is_pro:
            return False
        if self.pro_expires_at is None:
            return True
        return self.pro_expires_at > timezone.now()

    class Meta:
        db_table = "User"


class Profile(models.Model):
    user = models.OneToOneField(MyUser, on_delete=models.CASCADE)
    forget_token = models.CharField(max_length=1000)

    class Meta:
        db_table = "Forget_password"


class Image_c(models.Model):
    owner = models.ForeignKey(
        MyUser, on_delete=models.CASCADE, null=True, blank=True, related_name="uploaded_images"
    )
    image = models.ImageField(upload_to="image")

    class Meta:
        db_table = "image_convert"


class Video_c(models.Model):
    video_id = models.AutoField(primary_key=True)
    owner = models.ForeignKey(
        MyUser, on_delete=models.CASCADE, null=True, blank=True, related_name="uploaded_videos"
    )
    video = models.FileField(upload_to="Video")

    class Meta:
        db_table = "Video_convert"


class Gif_c(models.Model):
    gif_id = models.AutoField(primary_key=True)
    owner = models.ForeignKey(
        MyUser, on_delete=models.CASCADE, null=True, blank=True, related_name="uploaded_gifs"
    )
    source_file = models.FileField(upload_to="gif")

    class Meta:
        db_table = "Gif_convert"


class MobileAuthToken(models.Model):
    """Stores ONLY the SHA-256 hash of each Bearer token (raw token never saved in DB)."""
    user = models.ForeignKey(MyUser, on_delete=models.CASCADE, related_name="mobile_tokens")
    token_hash = models.CharField(max_length=64, unique=True, db_index=True)
    device_name = models.CharField(max_length=120, blank=True, default="Mobile Device")
    created_at = models.DateTimeField(auto_now_add=True)
    expires_at = models.DateTimeField()

    class Meta:
        db_table = "mobile_auth_tokens"


class EmailOTP(models.Model):
    """Stores ONLY the SHA-256 hash of a 6-digit email verification code (10-min TTL)."""
    email = models.EmailField(db_index=True)
    code_hash = models.CharField(max_length=64)
    attempts = models.PositiveSmallIntegerField(default=0)
    expires_at = models.DateTimeField()
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = "email_otps"


class ConversionJob(models.Model):
    """Persistent DB-backed conversion job state (survives worker restarts & multi-worker scaling)."""
    job_id = models.CharField(max_length=32, primary_key=True)
    owner = models.ForeignKey(
        MyUser, on_delete=models.CASCADE, null=True, blank=True, related_name="conversion_jobs"
    )
    status = models.CharField(max_length=16, default="running")
    percent = models.PositiveSmallIntegerField(default=0)
    stage = models.CharField(max_length=180, default="Starting...")
    result_json = models.TextField(blank=True, default="")
    error = models.TextField(blank=True, default="")
    created_at = models.DateTimeField(auto_now_add=True)
    deleted_at = models.DateTimeField(null=True, blank=True, db_index=True)

    class Meta:
        db_table = "conversion_jobs"
        indexes = [
            models.Index(fields=["owner", "-created_at"], name="idx_convjob_owner_created"),
            models.Index(fields=["owner", "deleted_at", "-created_at"], name="idx_convjob_owner_del_created"),
            models.Index(fields=["status", "created_at"], name="idx_convjob_status_created"),
        ]


class ProWaitlist(models.Model):
    """Tracks users joining the Celora Pro Web Photo Edit waitlist."""
    email = models.EmailField(unique=True, db_index=True)
    plan = models.CharField(max_length=24, default="monthly")
    source = models.CharField(max_length=40, default="web_photo_edit")
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = "pro_waitlist"


class UserActivityLog(models.Model):
    """Audit trail of logins, conversions, Pro grants, and security events for the Owner Dashboard."""
    user = models.ForeignKey(
        MyUser, on_delete=models.SET_NULL, null=True, blank=True, related_name="activity_logs"
    )
    email = models.CharField(max_length=255, db_index=True, blank=True, default="")
    event_type = models.CharField(max_length=40, db_index=True)
    ip_address = models.CharField(max_length=64, blank=True, default="")
    device_name = models.CharField(max_length=120, blank=True, default="")
    detail = models.TextField(blank=True, default="")
    created_at = models.DateTimeField(auto_now_add=True, db_index=True)

    class Meta:
        db_table = "user_activity_logs"
        ordering = ["-created_at"]


class TermsAcceptance(models.Model):
    """Append-only record proving which Terms/Privacy version a user accepted and when."""
    user = models.ForeignKey(
        MyUser, on_delete=models.SET_NULL, null=True, blank=True, related_name="terms_acceptances"
    )
    email = models.CharField(max_length=255, db_index=True, blank=True, default="")
    doc_type = models.CharField(max_length=32, db_index=True)  # "terms" | "privacy"
    version = models.CharField(max_length=32, default="2026-12")
    method = models.CharField(max_length=40, default="email_signup")
    ip_address = models.CharField(max_length=64, blank=True, default="")
    accepted_at = models.DateTimeField(auto_now_add=True, db_index=True)

    class Meta:
        db_table = "terms_acceptances"
        ordering = ["-accepted_at"]
        indexes = [
            models.Index(fields=["user", "doc_type", "-accepted_at"], name="idx_terms_user_doc_date"),
        ]

    def __str__(self):
        return f"{self.email} · {self.doc_type} v{self.version}"


class RateLimitEvent(models.Model):
    """P0 #5: Persistent DB-backed rate limit hit log (works across workers & Render restarts at $0)."""
    key = models.CharField(max_length=160, db_index=True)
    created_at = models.DateTimeField(auto_now_add=True, db_index=True)

    class Meta:
        indexes = [
            models.Index(fields=["key", "created_at"], name="rl_key_created_idx"),
        ]

    def __str__(self):
        return f"{self.key} @ {self.created_at}"


class AiUsageEvent(models.Model):
    """Batch 6: one reserved/completed AI operation for accurate daily quota counting.

    A row is created before processing starts (status=reserved) while holding a
    row lock on the user, so concurrent requests cannot race past the free
    daily limit. Failed/cancelled work is marked failed and does not count.
    """

    STATUS_CHOICES = [
        ("reserved", "Reserved"),
        ("completed", "Completed"),
        ("failed", "Failed"),
    ]
    user = models.ForeignKey(MyUser, on_delete=models.CASCADE, related_name="ai_usage_events")
    kind = models.CharField(max_length=40, db_index=True)
    status = models.CharField(max_length=16, choices=STATUS_CHOICES, default="reserved", db_index=True)
    job_id = models.CharField(max_length=32, blank=True, default="", db_index=True)
    timezone_name = models.CharField(max_length=64, blank=True, default="")
    created_at = models.DateTimeField(auto_now_add=True, db_index=True)
    completed_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        db_table = "ai_usage_events"
        indexes = [
            models.Index(fields=["user", "created_at"], name="ai_usage_user_created_idx"),
            models.Index(fields=["user", "status", "created_at"], name="ai_usage_user_status_idx"),
        ]

    def __str__(self):
        return f"AiUsage({self.user_id}, {self.kind}, {self.status})"


class UserWorkspaceSync(models.Model):
    """P2 #41: Cloud-synced custom presets, favorite styles, and darkroom preferences across Web & Android."""
    user = models.OneToOneField(MyUser, on_delete=models.CASCADE, related_name="workspace_sync")
    custom_presets_json = models.TextField(default="[]", blank=True)
    favorite_styles_json = models.TextField(default="[]", blank=True)
    preferences_json = models.TextField(default="{}", blank=True)
    updated_at = models.DateTimeField(auto_now=True)

    def __str__(self):
        return f"WorkspaceSync({self.user.email})"


class CreationShareLink(models.Model):
    """P2 #48: Private expiring share links for Celora creations with optional download permission."""
    token = models.CharField(max_length=40, primary_key=True)
    owner = models.ForeignKey(MyUser, on_delete=models.CASCADE, related_name="share_links")
    job = models.ForeignKey(ConversionJob, on_delete=models.CASCADE, related_name="share_links")
    allow_download = models.BooleanField(default=True)
    expires_at = models.DateTimeField(db_index=True)
    revoked_at = models.DateTimeField(null=True, blank=True)
    views_count = models.PositiveIntegerField(default=0)
    created_at = models.DateTimeField(auto_now_add=True)

    @property
    def is_active(self) -> bool:
        if self.revoked_at is not None:
            return False
        return bool(self.expires_at and self.expires_at > timezone.now())

    def __str__(self):
        return f"ShareLink({self.token}, job={self.job_id})"
