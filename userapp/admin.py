from django.contrib import admin
from userapp.models import MyUser, Profile, Image_c, Video_c, Gif_c, ProWaitlist

admin.site.register(MyUser)
admin.site.register(Profile)
admin.site.register(Image_c)
admin.site.register(Video_c)
admin.site.register(Gif_c)
admin.site.register(ProWaitlist)
