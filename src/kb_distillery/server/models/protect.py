"""Protected pages (mirrors kb_distillery.services.protect)."""
from typing import Literal

from kb_distillery.server.models.base import ApiModel


class ProtectList(ApiModel):
    pages: dict[str, Literal["structure", "content"]]      # slug -> level, from meta/protect.json


class ProtectSetRequest(ApiModel):
    slug: str
    level: Literal["none", "structure", "content"]


class ProtectStep(ApiModel):
    ok: bool
    sha: str | None = None
    version: str | None = None
    slug: str = ""
    level: str = ""
    reason: str | None = None
