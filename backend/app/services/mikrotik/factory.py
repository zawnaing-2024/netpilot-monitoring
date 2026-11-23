from .api import RouterOsApiConnector
from .base import Credentials
from .rest import RouterOsRestConnector


def connector_for(creds: Credentials):
    if creds.protocol == "api":
        return RouterOsApiConnector(creds)
    return RouterOsRestConnector(creds)
