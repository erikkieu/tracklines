FROM alpine:3.22
RUN apk add --no-cache ca-certificates curl unzip
RUN curl -fsSL -o /tmp/pb.zip https://github.com/pocketbase/pocketbase/releases/download/v0.30.0/pocketbase_0.30.0_linux_amd64.zip \
 && echo "fa3b8b78e268b9f04ebe4aa4962e7321a2c02dce5f60dc92473f384738f06db8  /tmp/pb.zip" | sha256sum -c - \
 && unzip -q /tmp/pb.zip pocketbase -d /app && rm /tmp/pb.zip
WORKDIR /app
COPY pb_hooks ./pb_hooks
COPY pb_public ./pb_public
# Rooms only live as long as the server is awake, which is all a party needs.
CMD ["sh", "-c", "./pocketbase serve --http=0.0.0.0:${PORT:-10000}"]
