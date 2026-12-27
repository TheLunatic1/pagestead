#!/bin/sh
# Starts the website. A host's disk belongs to root when it is new, so it is given to the
# user the program runs as, and only then does the program start, as that user.
set -e
mkdir -p /app/site/.cms
chown cms /app/site/.cms
if [ -n "$RENDER_EXTERNAL_HOSTNAME" ]; then
  export CMS_ALLOWED_HOSTS="${CMS_ALLOWED_HOSTS:+$CMS_ALLOWED_HOSTS,}$RENDER_EXTERNAL_HOSTNAME"
fi
export HOME=/app
exec setpriv --reuid=cms --regid=nogroup --clear-groups /app/pagestead start /app/site --host 0.0.0.0
