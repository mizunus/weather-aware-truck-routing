from datetime import timedelta, timezone

from django.utils import timezone as dj_tz
from rest_framework import serializers

from .providers import forecast_horizon


class PlaceSerializer(serializers.Serializer):
    lon = serializers.FloatField(min_value=-180, max_value=180)
    lat = serializers.FloatField(min_value=-90, max_value=90)
    label = serializers.CharField(required=False, allow_blank=True, max_length=300)


class PlanRequestSerializer(serializers.Serializer):
    origin = PlaceSerializer()
    destination = PlaceSerializer()
    departure = serializers.DateTimeField()
    load_lb = serializers.FloatField(min_value=0, max_value=200_000)
    interval_mi = serializers.ChoiceField(choices=[10, 25, 50])

    def validate_departure(self, value):
        value = value.astimezone(timezone.utc)
        if value < dj_tz.now() - timedelta(hours=1):
            raise serializers.ValidationError("Departure can't be in the past.")
        if value > forecast_horizon() - timedelta(days=2):
            raise serializers.ValidationError("Weather forecasts only reach ~2 weeks ahead. Pick an earlier departure.")
        return value

    def validate(self, attrs):
        o, d = attrs["origin"], attrs["destination"]
        if abs(o["lon"] - d["lon"]) < 1e-3 and abs(o["lat"] - d["lat"]) < 1e-3:
            raise serializers.ValidationError("Origin and destination are the same place.")
        return attrs
