from django.contrib import admin
from userapp.models import (
    ConversionJob,
    Gif_c,
    Image_c,
    MobileAuthToken,
    MyUser,
    ProWaitlist,
    Profile,
    UserActivityLog,
    Video_c,
)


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


admin.site.register(Profile)
admin.site.register(Image_c)
admin.site.register(Video_c)
admin.site.register(Gif_c)
admin.site.register(ProWaitlist)
admin.site.register(ConversionJob)
admin.site.register(MobileAuthToken)
