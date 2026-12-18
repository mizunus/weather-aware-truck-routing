from django.urls import path

from . import views

urlpatterns = [
    path("health", views.health_view),
    path("geocode", views.geocode_view),
    path("plan", views.plan_view),
    path("heatmap/<str:trip_id>", views.heatmap_view),
]
